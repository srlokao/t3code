// @effect-diagnostics nodeBuiltinImport:off - directory junctions need no privilege on Windows
import * as NodeFSP from "node:fs/promises";

import type { ClaudeSettings, ProviderInstanceEnvironment } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import * as HostProcess from "@t3tools/shared/HostProcess";

import { parseGitfileTarget } from "../../project/worktreeContainer.ts";
import { readClaudeSettingsEnv } from "./ClaudeSkills.ts";

const quotePath = Schema.encodeSync(Schema.fromJsonString(Schema.String));

export const resolveClaudeHomePath = Effect.fn("resolveClaudeHomePath")(function* (
  config: Pick<ClaudeSettings, "homePath">,
  environment?: NodeJS.ProcessEnv,
): Effect.fn.Return<string, never, Path.Path> {
  const path = yield* Path.Path;
  const home = yield* HostProcess.HomeDirectory;
  const homePath = config.homePath.trim();
  if (homePath.length > 0) {
    return path.resolve(expandHomePath(homePath, home));
  }
  // Inherited env vars are not shell-expanded, so a literal `~` stays literal.
  const inherited = environment?.CLAUDE_CONFIG_DIR?.trim() ?? "";
  if (inherited.length > 0) {
    return path.resolve(inherited);
  }
  return path.resolve(path.join(home, ".claude"));
});

export const resolveClaudeConfigDir = Effect.fn("resolveClaudeConfigDir")(function* (
  config: Pick<ClaudeSettings, "homePath" | "accountHomePath">,
  environment?: NodeJS.ProcessEnv,
): Effect.fn.Return<string, never, Path.Path> {
  const accountHomePath = config.accountHomePath.trim();
  if (accountHomePath.length === 0) return yield* resolveClaudeHomePath(config, environment);
  const path = yield* Path.Path;
  const home = yield* HostProcess.HomeDirectory;
  return path.resolve(expandHomePath(accountHomePath, home));
});

export const makeClaudeEnvironment = Effect.fn("makeClaudeEnvironment")(function* (
  config: Pick<ClaudeSettings, "homePath" | "accountHomePath">,
  baseEnv?: NodeJS.ProcessEnv,
): Effect.fn.Return<NodeJS.ProcessEnv, never, Path.Path> {
  const resolvedBaseEnv = baseEnv ?? process.env;
  if (config.accountHomePath.trim().length > 0) {
    return { ...resolvedBaseEnv, CLAUDE_CONFIG_DIR: yield* resolveClaudeConfigDir(config) };
  }
  const homePath = config.homePath.trim();
  if (homePath.length === 0) return resolvedBaseEnv;
  const resolvedHomePath = yield* resolveClaudeHomePath(config);
  return {
    ...resolvedBaseEnv,
    // Changing HOME hides macOS Keychain credentials; use CLAUDE_CONFIG_DIR to keep login access.
    CLAUDE_CONFIG_DIR: resolvedHomePath,
  };
});

// Sign-in state and Claude's own backups of it stay in each account directory.
const CLAUDE_ACCOUNT_PRIVATE_ENTRY_NAMES = new Set([".claude.json", "backups", "statsig"]);
const CLAUDE_ACCOUNT_PRIVATE_ENTRY_PATTERN = /^(?:\.credentials|\.claude\.json\.)/;

const isClaudeAccountPrivateEntry = (name: string): boolean =>
  CLAUDE_ACCOUNT_PRIVATE_ENTRY_NAMES.has(name) || CLAUDE_ACCOUNT_PRIVATE_ENTRY_PATTERN.test(name);

// Loose files in the shared home are mostly caches and history; only user configuration follows.
const CLAUDE_ACCOUNT_COPIED_FILE_NAMES = new Set([
  "settings.json",
  "CLAUDE.md",
  "keybindings.json",
]);

type ClaudeAccountEntry =
  | { readonly _tag: "Missing" }
  | { readonly _tag: "Link"; readonly target: string }
  | { readonly _tag: "Real" };

const readClaudeAccountEntry = Effect.fnUntraced(function* (entryPath: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  return yield* fileSystem.readLink(entryPath).pipe(
    Effect.map((target): ClaudeAccountEntry => ({ _tag: "Link", target })),
    Effect.catch((cause) => {
      if (cause.reason._tag === "NotFound") {
        return Effect.succeed<ClaudeAccountEntry>({ _tag: "Missing" });
      }
      // readLink fails for anything that is not a link, so an entry that stats is a real one.
      return fileSystem
        .stat(entryPath)
        .pipe(Effect.map((): ClaudeAccountEntry => ({ _tag: "Real" })));
    }),
  );
});

const claudeAccountBackupPath = Effect.fnUntraced(function* (entryPath: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const backupPath = `${entryPath}.account-backup`;
  const taken = yield* fileSystem.exists(backupPath).pipe(Effect.orElseSucceed(() => false));
  return taken ? `${backupPath}-${DateTime.toEpochMillis(yield* DateTime.now)}` : backupPath;
});

class ClaudeAccountLinkError extends Schema.TaggedError<ClaudeAccountLinkError>()(
  "ClaudeAccountLinkError",
  {
    linkPath: Schema.String,
    targetPath: Schema.String,
    cause: Schema.Defect(),
  },
) {}

const linkClaudeAccountDirectory = Effect.fnUntraced(function* (input: {
  readonly sharedPath: string;
  readonly accountPath: string;
}) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const entry = yield* readClaudeAccountEntry(input.accountPath);
  if (entry._tag === "Link") {
    if (
      path.resolve(path.dirname(input.accountPath), entry.target) === path.resolve(input.sharedPath)
    ) {
      return;
    }
    yield* fileSystem.remove(input.accountPath);
  }
  if (entry._tag === "Real") {
    yield* fileSystem.rename(input.accountPath, yield* claudeAccountBackupPath(input.accountPath));
  }
  yield* Effect.tryPromise({
    try: () =>
      NodeFSP.symlink(
        input.sharedPath,
        input.accountPath,
        platform === "win32" ? "junction" : "dir",
      ),
    catch: (cause) =>
      new ClaudeAccountLinkError({
        linkPath: input.accountPath,
        targetPath: input.sharedPath,
        cause,
      }),
  });
});

const isNewerMtime = (candidate: Option.Option<Date>, current: Option.Option<Date>): boolean =>
  Option.isSome(candidate) &&
  Option.isSome(current) &&
  candidate.value.getTime() > current.value.getTime();

const copyClaudeAccountFileIfNewer = Effect.fnUntraced(function* (input: {
  readonly sharedPath: string;
  readonly accountPath: string;
  readonly sharedMtime: Option.Option<Date>;
}) {
  const fileSystem = yield* FileSystem.FileSystem;
  const accountInfo = yield* fileSystem.stat(input.accountPath).pipe(
    Effect.asSome,
    Effect.catchIf(
      (cause) => cause.reason._tag === "NotFound",
      () => Effect.succeedNone,
    ),
  );
  if (Option.isSome(accountInfo) && !isNewerMtime(input.sharedMtime, accountInfo.value.mtime)) {
    return;
  }
  yield* fileSystem.copyFile(input.sharedPath, input.accountPath);
});

const materializeClaudeAccountEntry = Effect.fnUntraced(function* (input: {
  readonly name: string;
  readonly sharedHomePath: string;
  readonly accountHomePath: string;
}) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (isClaudeAccountPrivateEntry(input.name)) return;
  const sharedPath = path.join(input.sharedHomePath, input.name);
  const accountPath = path.join(input.accountHomePath, input.name);
  const info = yield* fileSystem.stat(sharedPath);
  if (info.type === "Directory") {
    return yield* linkClaudeAccountDirectory({ sharedPath, accountPath });
  }
  if (info.type === "File" && CLAUDE_ACCOUNT_COPIED_FILE_NAMES.has(input.name)) {
    return yield* copyClaudeAccountFileIfNewer({
      sharedPath,
      accountPath,
      sharedMtime: info.mtime,
    });
  }
});

// Never fails: a bad entry is logged and skipped, so one broken link cannot block a session.
export const materializeClaudeAccountHome = Effect.fn("materializeClaudeAccountHome")(
  function* (input: { readonly sharedHomePath: string; readonly accountHomePath: string }) {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const sharedHomePath = path.resolve(input.sharedHomePath);
    const accountHomePath = path.resolve(input.accountHomePath);
    if (sharedHomePath === accountHomePath) return;
    const entryNames = yield* Effect.gen(function* () {
      yield* fileSystem.makeDirectory(sharedHomePath, { recursive: true });
      yield* fileSystem.makeDirectory(path.join(sharedHomePath, "projects"), { recursive: true });
      yield* fileSystem.makeDirectory(accountHomePath, { recursive: true });
      return yield* fileSystem.readDirectory(sharedHomePath);
    }).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("claude.account-home.failed", {
          sharedHomePath,
          accountHomePath,
          cause,
        }).pipe(Effect.as(undefined)),
      ),
    );
    if (entryNames === undefined) return;
    yield* Effect.forEach(
      entryNames,
      (name) =>
        materializeClaudeAccountEntry({ name, sharedHomePath, accountHomePath }).pipe(
          Effect.catch((cause) =>
            Effect.logWarning("claude.account-home.entry-failed", { entry: name, cause }),
          ),
        ),
      { discard: true },
    );
  },
);

// A Claude Code session that launched T3 exports these. A claude spawned with them acts as part of
// that session: its session id, messaging socket and token, and effort.
const CLAUDE_HOST_SESSION_VARIABLES = [
  "CLAUDECODE",
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDE_CODE_HOST_SESSION_ID",
  "CLAUDE_CODE_CHILD_SESSION",
  "CLAUDE_CODE_SESSION_ATTENDED",
  "CLAUDE_CODE_MESSAGING_SOCKET",
  "CLAUDE_CODE_MESSAGING_TOKEN",
  "CLAUDE_CODE_EXECPATH",
  "CLAUDE_CODE_DESKTOP_APP_VERSION",
  "CLAUDE_EFFORT",
  "CLAUDE_PID",
  "CLAUDE_AGENT_SDK_VERSION",
];

/**
 * Base env for the Claude processes CajuCode runs, before `makeClaudeEnvironment`.
 * Claude Code reads its entrypoint from the process env, not its settings `env`, so CajuCode applies that override itself.
 */
export const mergeClaudeProcessEnvironment = Effect.fn("mergeClaudeProcessEnvironment")(function* (
  config: Pick<ClaudeSettings, "homePath" | "enabled">,
  instanceEnvironment: ProviderInstanceEnvironment | undefined,
  hostEnvironment: NodeJS.ProcessEnv,
) {
  const baseEnvironment: NodeJS.ProcessEnv = {
    ...hostEnvironment,
    CLAUDE_CODE_ENTRYPOINT: "cajucode",
  };
  for (const name of CLAUDE_HOST_SESSION_VARIABLES) delete baseEnvironment[name];
  // The desktop runs the server as Node through Electron. Commands Claude runs inherit its env, so
  // an Electron app they start (CajuCode itself, VS Code) would run as Node and exit.
  delete baseEnvironment.ELECTRON_RUN_AS_NODE;
  const environment = yield* mergeProviderInstanceEnvironment(instanceEnvironment, baseEnvironment);
  // A turned-off Claude never runs, so its settings stay unread.
  if (!config.enabled) return environment;
  const settingsEntrypoint = (yield* readClaudeSettingsEnv(config, undefined, environment))
    .CLAUDE_CODE_ENTRYPOINT;
  return settingsEntrypoint
    ? { ...environment, CLAUDE_CODE_ENTRYPOINT: settingsEntrypoint }
    : environment;
});

/** managed-mcp.json excludes other MCP config and forbids --strict-mcp-config; omit the flag when present. */
export const hasClaudeManagedMcpConfig = Effect.fn("hasClaudeManagedMcpConfig")(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const platform = yield* HostProcess.Platform;
  const managedMcpConfigPath =
    platform === "darwin"
      ? "/Library/Application Support/ClaudeCode/managed-mcp.json"
      : platform === "win32"
        ? "C:\\Program Files\\ClaudeCode\\managed-mcp.json"
        : "/etc/claude-code/managed-mcp.json";
  return yield* fileSystem.exists(managedMcpConfigPath).pipe(Effect.orElseSucceed(() => false));
});

// A worktree's .git file points at <main>/.git/worktrees/<name>, whose commondir leads back to
// <main>/.git. A bare repository has no main checkout, so its worktree keeps its own file.
// Untraced because claudeLocalSettingsDirectory already owns the span.
const mainCheckoutRoot = Effect.fnUntraced(function* (checkout: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  return yield* fileSystem.readFileString(path.join(checkout, ".git")).pipe(
    Effect.flatMap((pointer) => {
      const gitDir = parseGitfileTarget(pointer);
      if (gitDir === undefined) return Effect.succeed(checkout);
      const worktreeGitDir = path.resolve(checkout, gitDir);
      return fileSystem.readFileString(path.join(worktreeGitDir, "commondir")).pipe(
        Effect.map((commonDir) => {
          const common = path.resolve(worktreeGitDir, commonDir.trim());
          return path.basename(common) === ".git" ? path.dirname(common) : checkout;
        }),
      );
    }),
    Effect.orElseSucceed(() => checkout),
  );
});

// Claude Code keeps .claude/settings.local.json at the repository root, or in cwd outside a
// repository, on Windows, or when the root is home. Its owner check is skipped, so callers must
// stay safe when Claude Code ignores the root file.
export const claudeLocalSettingsDirectory = Effect.fn("claudeLocalSettingsDirectory")(function* (
  cwd: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if ((yield* HostProcess.Platform) === "win32") return cwd;
  for (let directory = cwd; ; directory = path.dirname(directory)) {
    const isCheckout = yield* fileSystem
      .exists(path.join(directory, ".git"))
      .pipe(Effect.orElseSucceed(() => false));
    if (isCheckout) {
      const root = yield* mainCheckoutRoot(directory);
      return root === (yield* HostProcess.HomeDirectory) ? cwd : root;
    }
    if (path.dirname(directory) === directory) return cwd;
  }
});

export const makeClaudeContinuationGroupKey = Effect.fn("makeClaudeContinuationGroupKey")(
  function* (
    config: Pick<ClaudeSettings, "homePath">,
    environment?: NodeJS.ProcessEnv,
  ): Effect.fn.Return<string, never, Path.Path | FileSystem.FileSystem> {
    const fileSystem = yield* FileSystem.FileSystem;
    const resolvedHomePath = yield* resolveClaudeHomePath(config, environment);
    // Two instances that reach one Claude home through a symlink share sessions, so they can resume.
    // Only the key uses the real path: the spawn keeps the literal path, which names the Keychain login.
    const canonicalHomePath = yield* fileSystem
      .realPath(resolvedHomePath)
      .pipe(Effect.orElseSucceed(() => resolvedHomePath));
    return `claude:home:${canonicalHomePath}`;
  },
);

export const makeClaudeCapabilitiesCacheKey = Effect.fn("makeClaudeCapabilitiesCacheKey")(
  function* (
    config: Pick<ClaudeSettings, "binaryPath" | "homePath">,
    cwd?: string,
    environment?: NodeJS.ProcessEnv,
  ): Effect.fn.Return<string, never, Path.Path> {
    const resolvedHomePath = yield* resolveClaudeHomePath(config, environment);
    return `${config.binaryPath}\0${resolvedHomePath}\0${cwd ?? ""}`;
  },
);

/** Separate spawn env from login commands to preserve literal paths, including relative inherited values. */
export const claudeSignedOutMessage = (input: {
  readonly configDir: string | undefined;
  readonly cwd: string;
}): string => {
  if (input.configDir !== undefined) {
    const quotedDir = quotePath(input.configDir);
    return `Claude account is not authenticated. Run \`$env:CLAUDE_CONFIG_DIR=${quotedDir}; claude auth login\` (PowerShell) or \`CLAUDE_CONFIG_DIR=${quotedDir} claude auth login\` (bash/zsh), then refresh or start a new thread.`;
  }
  return "Claude could not authenticate. For subscription login, run `claude auth login` on this environment's machine, then start a new thread. For API-key authentication, check this instance's configured credentials.";
};
