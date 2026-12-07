import { describe, expect, it } from "vite-plus/test";

import { accountPoolInstanceIds, isAccountPoolMember } from "./accountPool.ts";
import { ProviderDriverKind, ProviderInstanceId } from "./providerInstance.ts";

const account = (
  instanceId: string,
  options: {
    readonly accountOf?: string;
    readonly driver?: string;
    readonly enabled?: boolean;
  } = {},
) => ({
  instanceId: ProviderInstanceId.make(instanceId),
  driver: ProviderDriverKind.make(options.driver ?? "claudeAgent"),
  enabled: options.enabled ?? true,
  ...(options.accountOf === undefined
    ? {}
    : { accountOf: ProviderInstanceId.make(options.accountOf) }),
});

const id = (instanceId: string) => ProviderInstanceId.make(instanceId);

describe("account pools", () => {
  it("leaves a provider without a link as a pool of one", () => {
    const providers = [account("claude")];
    expect(accountPoolInstanceIds(providers, id("claude"))).toEqual(["claude"]);
    expect(isAccountPoolMember(providers, id("claude"))).toBe(false);
  });

  it("lists the primary first and its members in providers order, from any member", () => {
    const providers = [
      account("claude"),
      account("claude_work", { accountOf: "claude" }),
      account("claude_home", { accountOf: "claude" }),
    ];
    expect(accountPoolInstanceIds(providers, id("claude"))).toEqual([
      "claude",
      "claude_work",
      "claude_home",
    ]);
    expect(accountPoolInstanceIds(providers, id("claude_home"))).toEqual([
      "claude",
      "claude_work",
      "claude_home",
    ]);
    expect(isAccountPoolMember(providers, id("claude_work"))).toBe(true);
    expect(isAccountPoolMember(providers, id("claude"))).toBe(false);
  });

  it("rejects a member whose primary is missing", () => {
    const providers = [account("claude_work", { accountOf: "claude" })];
    expect(accountPoolInstanceIds(providers, id("claude_work"))).toEqual(["claude_work"]);
    expect(isAccountPoolMember(providers, id("claude_work"))).toBe(false);
  });

  it("rejects a member whose primary is disabled", () => {
    const providers = [
      account("claude", { enabled: false }),
      account("claude_work", { accountOf: "claude" }),
    ];
    expect(accountPoolInstanceIds(providers, id("claude"))).toEqual(["claude"]);
    expect(accountPoolInstanceIds(providers, id("claude_work"))).toEqual(["claude_work"]);
    expect(isAccountPoolMember(providers, id("claude_work"))).toBe(false);
  });

  it("rejects a member of another driver", () => {
    const providers = [
      account("claude"),
      account("codex_work", { accountOf: "claude", driver: "codex" }),
    ];
    expect(accountPoolInstanceIds(providers, id("claude"))).toEqual(["claude"]);
    expect(isAccountPoolMember(providers, id("codex_work"))).toBe(false);
  });

  it("rejects a chain: a member of a member never joins the pool", () => {
    const providers = [
      account("a", { accountOf: "b" }),
      account("b", { accountOf: "c" }),
      account("c"),
    ];
    expect(accountPoolInstanceIds(providers, id("a"))).toEqual(["a"]);
    expect(isAccountPoolMember(providers, id("a"))).toBe(false);
    expect(accountPoolInstanceIds(providers, id("c"))).toEqual(["c", "b"]);
  });

  it("leaves disabled members out of the pool", () => {
    const providers = [
      account("claude"),
      account("claude_work", { accountOf: "claude", enabled: false }),
      account("claude_home", { accountOf: "claude" }),
    ];
    expect(accountPoolInstanceIds(providers, id("claude"))).toEqual(["claude", "claude_home"]);
  });
});
