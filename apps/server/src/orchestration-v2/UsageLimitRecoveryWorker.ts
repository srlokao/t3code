import {
  CommandId,
  MessageId,
  type OrchestrationV2Command,
  type ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import type { OrchestrationV2DomainEvent } from "@t3tools/contracts";
import * as DueHint from "../scheduling/DueHint.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";
import { routineSpan } from "@t3tools/shared/observability";

export const MAX_OVERDUE_ARM_MS = 24 * 60 * 60 * 1000;

export function limitRecoveryCommand(
  thread: ProjectionStore.ProjectionLimitRecoveryCandidate,
  autoResume: boolean,
  nowMs: number,
  snooze = false,
): OrchestrationV2Command | null {
  if (
    thread.status !== "failed" ||
    thread.lastErrorClass !== "usage_limit" ||
    !thread.latestRunId ||
    !thread.usageLimitResetAt ||
    thread.archivedAt !== null ||
    thread.settledOverride === "settled" ||
    thread.pendingRuntimeRequest !== null
  )
    return null;
  const resetMs = Date.parse(thread.usageLimitResetAt);
  // An already-expired window reported with a fresh failure cannot start a retry loop.
  if (
    !Number.isFinite(resetMs) ||
    resetMs <= DateTime.toEpochMillis(thread.latestRunCompletedAt ?? thread.updatedAt)
  )
    return null;
  const identity = `${thread.id}:${thread.latestRunId}:${resetMs}`;
  const recovery = thread.limitRecovery;
  if (recovery?.runId !== thread.latestRunId || recovery.resetAt !== thread.usageLimitResetAt) {
    if (nowMs - resetMs > MAX_OVERDUE_ARM_MS) return null;
    if (!autoResume && (!snooze || resetMs <= nowMs)) return null;
    return {
      type: "thread.metadata.update",
      commandId: CommandId.make(`limit-arm:${identity}`),
      threadId: thread.id,
      limitRecovery: {
        runId: thread.latestRunId,
        resetAt: thread.usageLimitResetAt,
        autoResume,
        snooze: snooze && resetMs > nowMs,
      },
    };
  }
  if (
    !recovery.autoResume ||
    resetMs > nowMs ||
    (thread.snoozedUntil != null && DateTime.toEpochMillis(thread.snoozedUntil) > nowMs)
  )
    return null;
  const deliveryIdentity = `${identity}:${recovery.requestId ?? "legacy"}`;
  return {
    type: "message.dispatch",
    commandId: CommandId.make(`limit-resume:${deliveryIdentity}`),
    messageId: MessageId.make(`limit-resume:${deliveryIdentity}`),
    threadId: thread.id,
    usageLimitContinuationOfRunId: thread.latestRunId,
    ...(recovery.requestId === undefined
      ? {}
      : { usageLimitRecoveryRequestId: recovery.requestId }),
    text: "Continue where you left off.",
    attachments: [],
    dispatchMode: { type: "start_immediately" },
    createdBy: "agent",
    creationSource: "server",
  };
}

/**
 * Another account of the limited thread's provider that can take its model now: ready, signed in,
 * not known to be limited, with the most room left. Null when there is none.
 */
export function pickSwitchAccount(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly thread: ProjectionStore.ProjectionLimitRecoveryCandidate;
  /** Reset times of accounts seen hitting a limit, which their probes may not show yet. */
  readonly limitedUntil: ReadonlyMap<ProviderInstanceId, number>;
  readonly nowMs: number;
}): ProviderInstanceId | null {
  const { thread, nowMs } = input;
  const current = input.providers.find(
    (provider) => provider.instanceId === thread.providerInstanceId,
  );
  if (current === undefined) return null;
  const model = thread.modelSelection.model;
  let best: { readonly instanceId: ProviderInstanceId; readonly used: number } | null = null;
  for (const provider of input.providers) {
    if (
      provider.instanceId === thread.providerInstanceId ||
      provider.driver !== current.driver ||
      !provider.enabled ||
      !provider.installed ||
      provider.status !== "ready" ||
      provider.availability === "unavailable" ||
      provider.auth.status === "unauthenticated" ||
      !provider.models.some((candidate) => candidate.slug === model) ||
      (input.limitedUntil.get(provider.instanceId) ?? 0) > nowMs
    )
      continue;
    let used = 0;
    for (const window of provider.usageLimits?.windows ?? []) {
      if (window.modelIds !== undefined && !window.modelIds.includes(model)) continue;
      if (window.resetsAt !== undefined && Date.parse(window.resetsAt) <= nowMs) continue;
      used = Math.max(used, window.usedPercent);
    }
    if (used >= 100 || provider.usageLimits?.zeroSpendCap === true) continue;
    if (best === null || used < best.used) best = { instanceId: provider.instanceId, used };
  }
  return best?.instanceId ?? null;
}

export function switchAccountCommand(
  thread: ProjectionStore.ProjectionLimitRecoveryCandidate,
  instanceId: ProviderInstanceId,
): OrchestrationV2Command | null {
  if (!thread.latestRunId) return null;
  const identity = `${thread.id}:${thread.latestRunId}:${instanceId}`;
  return {
    type: "message.dispatch",
    commandId: CommandId.make(`limit-switch:${identity}`),
    messageId: MessageId.make(`limit-switch:${identity}`),
    threadId: thread.id,
    manualContinuationOfRunId: thread.latestRunId,
    modelSelection: { ...thread.modelSelection, instanceId },
    text: "Continue where you left off.",
    attachments: [],
    dispatchMode: { type: "start_immediately" },
    createdBy: "agent",
    creationSource: "server",
  };
}

// Events that can make a thread a candidate or change its command; streaming items cannot.
const affectsLimitRecovery = (event: OrchestrationV2DomainEvent) =>
  event.type.startsWith("thread.") ||
  event.type === "run.created" ||
  event.type === "run.updated" ||
  event.type === "runtime-request.updated" ||
  event.type.startsWith("provider-session.") ||
  (event.type === "turn-item.updated" && event.payload.type === "error");

const makeSweep = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const settings = yield* ServerSettings.ServerSettingsService;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const due = DueHint.make();
  // Kept in memory: after a restart an account is at worst tried once more.
  const limitedUntil = new Map<ProviderInstanceId, number>();
  // A switch the orchestrator refused falls back to waiting for the reset instead of retrying.
  const attemptedSwitches = new Set<CommandId>();
  yield* forkParked(
    Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
      affectsLimitRecovery(event) ? due.invalidate : Effect.void,
    ),
  );
  yield* forkParked(Stream.runForEach(settings.streamChanges, () => due.invalidate));
  // A waiting thread can move once another account frees up.
  yield* forkParked(
    Stream.runForEach(providerRegistry.streamChanges, () =>
      settings.getSettings.pipe(
        Effect.flatMap((preferences) =>
          preferences.switchLimitedAccounts ? due.invalidate : Effect.void,
        ),
      ),
    ),
  );
  return Effect.fn("UsageLimitRecoveryWorker.sweep", { attributes: routineSpan })(function* () {
    const now = yield* DateTime.now;
    const nowMs = DateTime.toEpochMillis(now);
    if (yield* due.isIdle(nowMs)) return;
    const readVersion = yield* due.version;
    const preferences = yield* settings.getSettings;
    const candidates = yield* projections.getLimitRecoveryCandidates({
      now,
      autoResume: preferences.autoResumeLimitedThreads,
      snooze: preferences.snoozeLimitedThreads,
      switchAccounts: preferences.switchLimitedAccounts,
    });
    let acted = false;
    const switchAccounts = preferences.switchLimitedAccounts;
    const providers = switchAccounts ? yield* providerRegistry.getProviders : [];
    for (const thread of candidates) {
      const resetMs = Date.parse(thread.usageLimitResetAt ?? "");
      if (resetMs > nowMs) {
        limitedUntil.set(
          thread.providerInstanceId,
          Math.max(limitedUntil.get(thread.providerInstanceId) ?? 0, resetMs),
        );
      }
    }
    for (const thread of candidates) {
      const switchTo =
        switchAccounts && Date.parse(thread.usageLimitResetAt ?? "") > nowMs
          ? pickSwitchAccount({ providers, thread, limitedUntil, nowMs })
          : null;
      const switchCommand = switchTo === null ? null : switchAccountCommand(thread, switchTo);
      const command =
        switchCommand !== null && !attemptedSwitches.has(switchCommand.commandId)
          ? switchCommand
          : limitRecoveryCommand(
              thread,
              preferences.autoResumeLimitedThreads,
              nowMs,
              preferences.snoozeLimitedThreads,
            );
      if (switchCommand !== null && command === switchCommand) {
        attemptedSwitches.add(switchCommand.commandId);
      }
      if (command === null) continue;
      acted = true;
      yield* Effect.gen(function* () {
        if (command.type === "thread.metadata.update" && command.limitRecovery != null) {
          yield* orchestrator.autoArmLimitRecovery({
            commandId: command.commandId,
            threadId: command.threadId,
            limitRecovery: command.limitRecovery,
          });
        } else {
          yield* threads.dispatch(command);
        }
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("orchestration-v2.limit-recovery.dispatch-failed", {
            threadId: thread.id,
            cause,
          }),
        ),
      );
    }
    // A sweep that acted, or failed to, re-checks on the next tick.
    if (acted) return;
    const wakeAt = yield* projections.getLimitRecoveryWakeAt(now);
    yield* due.record(readVersion, wakeAt ?? Infinity, nowMs);
  });
});

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const sweep = yield* makeSweep;
    const scheduler = yield* Scheduler.Scheduler;
    yield* scheduler.register("usage-limit-recovery", sweep());
  }),
);
