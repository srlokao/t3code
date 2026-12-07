import { assert, describe, it } from "@effect/vitest";
import { ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";

import { accountUsageScore, pickPoolAccount } from "./accountPoolRouting.ts";

const nowMs = Date.parse("2026-10-19T12:00:00.000Z");
const id = (instanceId: string) => ProviderInstanceId.make(instanceId);

const account = (instanceId: string, overrides: Partial<ServerProvider> = {}): ServerProvider =>
  ({
    instanceId: id(instanceId),
    driver: "claudeAgent",
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    models: [{ slug: "claude-opus", name: "Opus", isCustom: false }],
    ...overrides,
  }) as ServerProvider;

const usage = (usedPercent: number) => ({
  checkedAt: "2026-10-19T12:00:00.000Z",
  windows: [
    {
      id: "five_hour",
      kind: "session" as const,
      label: "Session",
      usedPercent,
    },
  ],
});

const pool = (primaryUsed: number, memberUsed: number) => [
  account("claude", { usageLimits: usage(primaryUsed) }),
  account("claude_work", { accountOf: id("claude"), usageLimits: usage(memberUsed) }),
];

const pick = (
  providers: ReadonlyArray<ServerProvider>,
  requested: string,
  current: string | null,
) =>
  pickPoolAccount({
    providers,
    requested: id(requested),
    current: current === null ? null : id(current),
    model: "claude-opus",
    nowMs,
  });

describe("accountUsageScore", () => {
  it("reports the most used window that applies, and null when the account cannot take a turn", () => {
    assert.equal(
      accountUsageScore(account("claude", { usageLimits: usage(40) }), "claude-opus", nowMs),
      40,
    );
    assert.isNull(
      accountUsageScore(account("claude", { usageLimits: usage(100) }), "claude-opus", nowMs),
    );
    assert.isNull(
      accountUsageScore(
        account("claude", { auth: { status: "unauthenticated" } as never }),
        "claude-opus",
        nowMs,
      ),
    );
    assert.isNull(accountUsageScore(account("claude"), "claude-haiku", nowMs));
  });
});

describe("pickPoolAccount", () => {
  it("passes a request through when no pool links it", () => {
    assert.equal(pick([account("claude"), account("codex")], "claude", null), "claude");
  });

  it("keeps a usable current account even when another account has more room", () => {
    assert.equal(pick(pool(60, 0), "claude", "claude_work"), "claude_work");
  });

  it("moves off a current account at its limit to the least used account", () => {
    const providers = [
      account("claude", { usageLimits: usage(100) }),
      account("claude_work", { accountOf: id("claude"), usageLimits: usage(30) }),
      account("claude_home", { accountOf: id("claude"), usageLimits: usage(10) }),
    ];
    assert.equal(pick(providers, "claude", "claude"), "claude_home");
  });

  it("sends a new thread to the least used account", () => {
    const providers = [
      account("claude", { usageLimits: usage(60) }),
      account("claude_work", { accountOf: id("claude"), usageLimits: usage(20) }),
      account("claude_home", { accountOf: id("claude"), usageLimits: usage(40) }),
    ];
    assert.equal(pick(providers, "claude", null), "claude_work");
  });

  it("falls back to the current account, or the request, when every account is at its limit", () => {
    const limited = [
      account("claude", { usageLimits: usage(100) }),
      account("claude_work", { accountOf: id("claude"), usageLimits: usage(100) }),
    ];
    assert.equal(pick(limited, "claude", "claude_work"), "claude_work");
    assert.equal(pick(limited, "claude", null), "claude");
  });

  it("keeps the primary when a member is requested and the primary is usable", () => {
    assert.equal(pick(pool(10, 0), "claude_work", "claude"), "claude");
  });
});
