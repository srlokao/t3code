import { assert, describe, it } from "@effect/vitest";
import {
  ProviderInstanceId,
  RunId,
  ThreadId,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ServerCommand,
  type ServerProvider,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";
import * as UsageLimitRecoveryWorker from "./UsageLimitRecoveryWorker.ts";
import {
  limitRecoveryCommand,
  pickSwitchAccount,
  switchAccountCommand,
} from "./UsageLimitRecoveryWorker.ts";

it.effect("idle sweeps skip SQL until the next wake time or a relevant event", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(Date.parse("2026-07-01T09:00:00.000Z"));
    const startMs = Date.parse("2026-07-01T09:00:00.000Z");
    const queries = yield* Queue.unbounded<number>();
    const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
    const layer = UsageLimitRecoveryWorker.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Scheduler.layer,
          Layer.mock(ProjectionStore.ProjectionStoreV2)({
            getLimitRecoveryCandidates: () =>
              Clock.currentTimeMillis.pipe(
                Effect.flatMap((nowMs) => Queue.offer(queries, nowMs - startMs)),
                Effect.as([]),
              ),
            // One armed thread resets at 60s.
            getLimitRecoveryWakeAt: (now) =>
              Effect.succeed(
                DateTime.toEpochMillis(now) < startMs + 60_000 ? startMs + 60_000 : null,
              ),
          }),
          Layer.mock(ThreadManagement.ThreadManagementService)({}),
          Layer.mock(ProviderRegistry.ProviderRegistry)({
            getProviders: Effect.succeed([]),
            streamChanges: Stream.never,
          }),
          Layer.mock(Orchestrator.OrchestratorV2)({
            streamDomainEvents: Stream.fromQueue(events),
          }),
          Layer.mock(ServerSettings.ServerSettingsService)({
            getSettings: Effect.succeed({
              autoResumeLimitedThreads: true,
              snoozeLimitedThreads: false,
            } as never),
            streamChanges: Stream.never,
          }),
        ),
      ),
    );
    yield* Effect.gen(function* () {
      assert.equal(yield* Queue.take(queries), 0);
      // Eleven idle ticks before the recorded wake time, then the wake tick itself.
      yield* TestClock.adjust("60 seconds");
      assert.equal(yield* Queue.take(queries), 60_000);
      yield* Queue.offer(events, {
        type: "turn-item.updated",
        payload: { type: "assistant_message" },
      } as never);
      yield* TestClock.adjust("30 seconds");
      yield* Queue.offer(events, { type: "run.updated", payload: { status: "failed" } } as never);
      yield* TestClock.adjust("5 seconds");
      // A streaming item at 90s does not wake it; the failed run does on the 95s tick.
      assert.equal(yield* Queue.take(queries), 95_000);
    }).pipe(Effect.provide(layer));
  }),
);

const HOUR_MS = 60 * 60 * 1000;
const nowMs = Date.parse("2026-10-19T12:00:00.000Z");

const failedThread = (failedAgoMs: number, resetAgoMs: number) => {
  const failedAt = DateTime.makeUnsafe(nowMs - failedAgoMs);
  const candidate: ProjectionStore.ProjectionLimitRecoveryCandidate = {
    id: ThreadId.make("thread:limited"),
    status: "failed",
    lastErrorClass: "usage_limit",
    usageLimitResetAt: DateTime.formatIso(DateTime.makeUnsafe(nowMs - resetAgoMs)),
    latestRunId: RunId.make("run:limited"),
    latestRunCompletedAt: failedAt,
    updatedAt: failedAt,
    archivedAt: null,
    settledOverride: null,
    pendingRuntimeRequest: null,
    limitRecovery: null,
    snoozedUntil: null,
    providerInstanceId: ProviderInstanceId.make("claude"),
    modelSelection: { instanceId: ProviderInstanceId.make("claude"), model: "claude-opus" },
  };
  return candidate;
};

describe("limitRecoveryCommand arming", () => {
  it("does not freshly arm a failure whose reset passed days ago", () => {
    const thread = failedThread(5 * 24 * HOUR_MS, 4 * 24 * HOUR_MS);
    assert.isNull(limitRecoveryCommand(thread, true, nowMs));
    assert.isNull(limitRecoveryCommand(thread, true, nowMs, true));
  });

  it("still arms a failure whose reset only just passed", () => {
    const thread = failedThread(6 * HOUR_MS, HOUR_MS);
    const arm = limitRecoveryCommand(thread, true, nowMs);
    assert.equal(arm?.type, "thread.metadata.update");
  });

  it("arms a reset that is exactly 24 hours overdue", () => {
    const thread = failedThread(30 * HOUR_MS, 24 * HOUR_MS);
    const arm = limitRecoveryCommand(thread, true, nowMs);
    assert.equal(arm?.type, "thread.metadata.update");
  });

  it("does not arm a reset that is 24 hours and 1ms overdue", () => {
    const thread = failedThread(30 * HOUR_MS, 24 * HOUR_MS + 1);
    assert.isNull(limitRecoveryCommand(thread, true, nowMs));
  });
});

const claudeAccount = (
  instanceId: string,
  overrides: Partial<ServerProvider> = {},
): ServerProvider =>
  ({
    instanceId: ProviderInstanceId.make(instanceId),
    driver: "claudeAgent",
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    models: [{ slug: "claude-opus", name: "Opus", isCustom: false }],
    ...overrides,
  }) as ServerProvider;

const usage = (usedPercent: number, resetsAt?: string) => ({
  checkedAt: "2026-10-19T12:00:00.000Z",
  windows: [
    {
      id: "five_hour",
      kind: "session" as const,
      label: "Session",
      usedPercent,
      ...(resetsAt === undefined ? {} : { resetsAt }),
    },
  ],
});

describe("pickSwitchAccount", () => {
  const thread = failedThread(0, -HOUR_MS);
  const pick = (
    providers: ReadonlyArray<ServerProvider>,
    limitedUntil = new Map<ProviderInstanceId, number>(),
  ) => pickSwitchAccount({ providers, thread, limitedUntil, nowMs, onlyPool: false });

  it("picks the ready account of the same provider with the most room", () => {
    assert.equal(
      pick([
        claudeAccount("claude"),
        claudeAccount("claude_busy", { usageLimits: usage(80) }),
        claudeAccount("claude_free", { usageLimits: usage(10) }),
        claudeAccount("codex", { driver: "codex" as never }),
      ]),
      "claude_free",
    );
  });

  it("skips accounts that are limited, signed out, disabled, or lack the model", () => {
    assert.isNull(
      pick([
        claudeAccount("claude"),
        claudeAccount("full", { usageLimits: usage(100) }),
        claudeAccount("signed_out", { auth: { status: "unauthenticated" } as never }),
        claudeAccount("off", { enabled: false }),
        claudeAccount("no_model", { models: [] }),
        claudeAccount("erroring", { status: "error" }),
      ]),
    );
  });

  it("counts a full window again once it has reset", () => {
    const resetAt = DateTime.formatIso(DateTime.makeUnsafe(nowMs - 1));
    assert.equal(
      pick([claudeAccount("claude"), claudeAccount("next", { usageLimits: usage(100, resetAt) })]),
      "next",
    );
  });

  it("skips an account seen hitting its limit before its probe shows it", () => {
    const limited = new Map([[ProviderInstanceId.make("next"), nowMs + HOUR_MS]]);
    assert.isNull(pick([claudeAccount("claude"), claudeAccount("next")], limited));
  });

  it("continues the failed run on the chosen account with the same model", () => {
    const command = switchAccountCommand(thread, ProviderInstanceId.make("next"));
    assert.deepInclude(command, {
      type: "message.dispatch",
      manualContinuationOfRunId: thread.latestRunId ?? undefined,
      modelSelection: { instanceId: ProviderInstanceId.make("next"), model: "claude-opus" },
    });
  });

  it("only picks accounts of the thread's pool when asked to", () => {
    const pooled = [
      claudeAccount("claude", { usageLimits: usage(100) }),
      claudeAccount("claude_work", {
        accountOf: ProviderInstanceId.make("claude"),
        usageLimits: usage(50),
      }),
      claudeAccount("claude_free", { usageLimits: usage(10) }),
    ];
    assert.equal(
      pickSwitchAccount({
        providers: pooled,
        thread,
        limitedUntil: new Map(),
        nowMs,
        onlyPool: true,
      }),
      "claude_work",
    );
  });
});

describe("account pool switching", () => {
  const poolProviders = [
    claudeAccount("claude", { usageLimits: usage(100) }),
    claudeAccount("claude_work", {
      accountOf: ProviderInstanceId.make("claude"),
      usageLimits: usage(10),
    }),
  ];

  const withWorker = (
    providers: ReadonlyArray<ServerProvider>,
    candidates: ReadonlyArray<ProjectionStore.ProjectionLimitRecoveryCandidate>,
    body: (
      dispatched: Queue.Queue<OrchestrationV2ServerCommand>,
      swept: Queue.Queue<void>,
    ) => Effect.Effect<void>,
  ) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(nowMs);
      const dispatched = yield* Queue.unbounded<OrchestrationV2ServerCommand>();
      const swept = yield* Queue.unbounded<void>();
      const layer = UsageLimitRecoveryWorker.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Scheduler.layer,
            Layer.mock(ProjectionStore.ProjectionStoreV2)({
              getLimitRecoveryCandidates: () => Effect.succeed(candidates),
              getLimitRecoveryWakeAt: () => Queue.offer(swept, undefined).pipe(Effect.as(null)),
            }),
            Layer.mock(ThreadManagement.ThreadManagementService)({
              dispatch: (command) =>
                Queue.offer(dispatched, command).pipe(
                  Effect.as({ sequence: 1, storedEvents: [] } as never),
                ),
            }),
            Layer.mock(ProviderRegistry.ProviderRegistry)({
              getProviders: Effect.succeed(providers),
              streamChanges: Stream.never,
            }),
            Layer.mock(Orchestrator.OrchestratorV2)({ streamDomainEvents: Stream.never }),
            Layer.mock(ServerSettings.ServerSettingsService)({
              getSettings: Effect.succeed({
                autoResumeLimitedThreads: false,
                snoozeLimitedThreads: false,
                switchLimitedAccounts: false,
              } as never),
              streamChanges: Stream.never,
            }),
          ),
        ),
      );
      yield* body(dispatched, swept).pipe(Effect.provide(layer));
    });

  it.effect("moves a limited thread to another account of its pool when switching is off", () =>
    withWorker(poolProviders, [failedThread(0, -HOUR_MS)], (dispatched) =>
      Effect.gen(function* () {
        const command = yield* Queue.take(dispatched);
        assert.deepInclude(command, {
          type: "message.dispatch",
          modelSelection: {
            instanceId: ProviderInstanceId.make("claude_work"),
            model: "claude-opus",
          },
        });
      }),
    ),
  );

  it.effect("leaves a limited thread outside any pool alone when switching is off", () =>
    withWorker(
      [
        claudeAccount("claude", { usageLimits: usage(100) }),
        claudeAccount("claude_spare", { usageLimits: usage(10) }),
      ],
      [failedThread(0, -HOUR_MS)],
      (dispatched, swept) =>
        Effect.gen(function* () {
          yield* Queue.take(swept);
          assert.equal(yield* Queue.size(dispatched), 0);
        }),
    ),
  );
});
