import {
  ProviderSetupError,
  SignInUrl,
  type ClaudeSettings,
  type ProviderAuthState,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import type { ProviderAuthController } from "@t3tools/provider-core/server/auth";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import {
  makeClaudeEnvironment,
  materializeClaudeAccountHome,
  resolveClaudeConfigDir,
  resolveClaudeHomePath,
} from "./ClaudeHome.ts";

const URL_PATTERN = /https:\/\/[^\s"'<>]+/u;
const decodeSignInUrl = Schema.decodeUnknownOption(SignInUrl);

const extractSignInUrl = (chunk: string): typeof SignInUrl.Type | null => {
  const match = URL_PATTERN.exec(chunk);
  if (!match) return null;
  const decoded = decodeSignInUrl(match[0]);
  return decoded._tag === "Some" ? decoded.value : null;
};

export const makeClaudeAuthController = Effect.fn("makeClaudeAuthController")(function* (input: {
  readonly instanceId: ProviderInstanceId;
  readonly config: Pick<ClaudeSettings, "binaryPath" | "homePath" | "accountHomePath">;
  readonly processEnv: NodeJS.ProcessEnv;
  readonly invalidateCaches: Effect.Effect<void>;
  readonly refreshSnapshot: Effect.Effect<void>;
}): Effect.fn.Return<
  ProviderAuthController,
  never,
  ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path | Scope.Scope
> {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const controllerScope = yield* Scope.Scope;

  const makeState = (
    patch: Partial<ProviderAuthState> & Pick<ProviderAuthState, "phase">,
  ): ProviderAuthState => ({
    instanceId: input.instanceId,
    phase: patch.phase,
    flowId: patch.flowId ?? null,
    authorizationUrl: patch.authorizationUrl ?? null,
    expiresAt: patch.expiresAt ?? null,
    message: patch.message ?? null,
    credentialOwner: "provider",
  });

  const idleState = makeState({ phase: "idle" });
  const stateRef = yield* SubscriptionRef.make<ProviderAuthState>(idleState);
  let flowCounter = 0;
  const activeFlowRef = yield* Ref.make<{
    readonly flowId: string;
    readonly fiber: Fiber.Fiber<void, never>;
  } | null>(null);

  const buildCommandEnv = makeClaudeEnvironment(input.config, input.processEnv).pipe(
    Effect.provideService(Path.Path, path),
  );

  const ensureConfigDir = Effect.gen(function* () {
    const resolved = yield* resolveClaudeConfigDir(input.config, input.processEnv).pipe(
      Effect.provideService(Path.Path, path),
    );
    yield* fileSystem
      .makeDirectory(resolved, { recursive: true })
      .pipe(Effect.orElseSucceed(() => undefined));
    if (input.config.accountHomePath.trim().length > 0) {
      const sharedHomePath = yield* resolveClaudeHomePath(input.config, input.processEnv).pipe(
        Effect.provideService(Path.Path, path),
      );
      yield* materializeClaudeAccountHome({ sharedHomePath, accountHomePath: resolved }).pipe(
        Effect.provideService(FileSystem.FileSystem, fileSystem),
        Effect.provideService(Path.Path, path),
      );
    }
  });

  const refreshAfterAuthChange = input.invalidateCaches.pipe(Effect.andThen(input.refreshSnapshot));

  const cancelActiveFlow = Effect.gen(function* () {
    const active = yield* Ref.getAndSet(activeFlowRef, null);
    if (active !== null) {
      yield* Fiber.interrupt(active.fiber);
    }
  });

  const start: ProviderAuthController["start"] = Effect.fn("ClaudeAuth.start")(
    function* (_ownerSessionId, stopSessions) {
      yield* cancelActiveFlow;
      if (stopSessions) {
        yield* stopSessions.pipe(Effect.orElseSucceed(() => undefined));
      }
      yield* ensureConfigDir;
      const env = yield* buildCommandEnv;
      flowCounter += 1;
      const flowId = `claude-auth-${String(flowCounter)}`;

      yield* SubscriptionRef.set(
        stateRef,
        makeState({
          phase: "waiting",
          flowId,
          message: "Finish signing in in your browser.",
        }),
      );

      const scanChunk = Effect.fnUntraced(function* (chunk: string) {
        const found = extractSignInUrl(chunk);
        if (!found) return;
        yield* SubscriptionRef.update(stateRef, (current) =>
          current.flowId === flowId && current.authorizationUrl === null
            ? makeState({
                phase: current.phase,
                flowId: current.flowId,
                authorizationUrl: found,
                message: current.message,
              })
            : current,
        );
      });

      const loginTask = Effect.scoped(
        Effect.gen(function* () {
          const spawnCommand = yield* resolveSpawnCommand(
            input.config.binaryPath,
            ["auth", "login"],
            { env },
          ).pipe(
            Effect.provideService(FileSystem.FileSystem, fileSystem),
            Effect.provideService(Path.Path, path),
          );
          const command = ChildProcess.make(spawnCommand.command, spawnCommand.args, {
            env,
            shell: spawnCommand.shell,
            stdin: "ignore",
          });
          const handle = yield* spawner.spawn(command);
          const drainStream = (stream: Stream.Stream<Uint8Array, unknown>) =>
            stream.pipe(
              Stream.decodeText(),
              Stream.runForEach(scanChunk),
              Effect.orElseSucceed(() => undefined),
            );
          const [exitCode] = yield* Effect.all(
            [handle.exitCode, drainStream(handle.stdout), drainStream(handle.stderr)],
            { concurrency: "unbounded" },
          );
          if (exitCode !== 0) {
            yield* SubscriptionRef.update(stateRef, (current) =>
              current.flowId === flowId
                ? makeState({
                    phase: "failed",
                    flowId,
                    message: `Claude sign-in exited with code ${String(exitCode)}.`,
                  })
                : current,
            );
            return;
          }
          yield* SubscriptionRef.update(stateRef, (current) =>
            current.flowId === flowId
              ? makeState({
                  phase: "verifying",
                  flowId,
                  message: "Checking your account…",
                })
              : current,
          );
          yield* refreshAfterAuthChange;
          yield* SubscriptionRef.update(stateRef, (current) =>
            current.flowId === flowId
              ? makeState({
                  phase: "succeeded",
                  flowId,
                  message: "Signed in.",
                })
              : current,
          );
        }),
      ).pipe(
        Effect.catchCause((cause) =>
          SubscriptionRef.update(stateRef, (current) =>
            current.flowId === flowId
              ? makeState({
                  phase: "failed",
                  flowId,
                  message: `Could not launch Claude sign-in: ${String(cause)}`,
                })
              : current,
          ),
        ),
        Effect.ensuring(
          Ref.update(activeFlowRef, (current) => (current?.flowId === flowId ? null : current)),
        ),
      );

      const fiber = yield* Effect.forkIn(loginTask, controllerScope);
      yield* Ref.set(activeFlowRef, { flowId, fiber });
      return yield* SubscriptionRef.get(stateRef);
    },
    Effect.mapError(
      (cause) =>
        new ProviderSetupError({
          instanceId: input.instanceId,
          operation: "start",
          detail: `Failed to start Claude authentication: ${String(cause)}`,
        }),
    ),
  );

  const complete: ProviderAuthController["complete"] = () => SubscriptionRef.get(stateRef);

  const cancel: ProviderAuthController["cancel"] = Effect.fn("ClaudeAuth.cancel")(
    function* (_ownerSessionId, flowId) {
      const active = yield* Ref.get(activeFlowRef);
      if (active !== null && active.flowId === flowId) {
        yield* cancelActiveFlow;
      }
      const next = makeState({
        phase: "cancelled",
        message: "Sign-in cancelled.",
      });
      yield* SubscriptionRef.set(stateRef, next);
      return next;
    },
  );

  const logout: ProviderAuthController["logout"] = Effect.fn("ClaudeAuth.logout")(
    function* (stopSessions) {
      yield* cancelActiveFlow;
      yield* stopSessions.pipe(Effect.orElseSucceed(() => undefined));
      const env = yield* buildCommandEnv;
      yield* Effect.scoped(
        Effect.gen(function* () {
          const spawnCommand = yield* resolveSpawnCommand(
            input.config.binaryPath,
            ["auth", "logout"],
            { env },
          ).pipe(
            Effect.provideService(FileSystem.FileSystem, fileSystem),
            Effect.provideService(Path.Path, path),
          );
          const command = ChildProcess.make(spawnCommand.command, spawnCommand.args, {
            env,
            shell: spawnCommand.shell,
            stdin: "ignore",
          });
          const handle = yield* spawner.spawn(command);
          yield* handle.exitCode;
        }),
      ).pipe(Effect.orElseSucceed(() => undefined));
      yield* refreshAfterAuthChange;
      yield* SubscriptionRef.set(stateRef, idleState);
      return idleState;
    },
    Effect.mapError(
      (cause) =>
        new ProviderSetupError({
          instanceId: input.instanceId,
          operation: "logout",
          detail: `Failed to sign out of Claude: ${String(cause)}`,
        }),
    ),
  );

  return {
    credentialBinding: { owner: "provider", key: `claude:${input.instanceId}` },
    start,
    complete,
    cancel,
    logout,
    subscribe: () =>
      Stream.concat(
        Stream.fromEffect(SubscriptionRef.get(stateRef)),
        SubscriptionRef.changes(stateRef),
      ),
  } satisfies ProviderAuthController;
});
