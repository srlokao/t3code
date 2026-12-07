import {
  AuthProvidersManageScope,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerSettings,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildProviderInstanceOverridePatch,
  claudeExtraAccountInstance,
  nextClaudeAccountNumber,
  resolveRemoteOperateAccess,
} from "./ProviderSettingsPanel.logic";

describe("Claude extra accounts", () => {
  it("numbers a new extra account after the taken ones", () => {
    expect(nextClaudeAccountNumber(new Set())).toBe(2);
    expect(
      nextClaudeAccountNumber(new Set(["claudeAgent", "claudeAgent_2", "claudeAgent_3"])),
    ).toBe(4);
  });

  it("keeps a separate Claude home as the extra account's home", () => {
    expect(
      claudeExtraAccountInstance({
        instanceId: ProviderInstanceId.make("claudeAgent_work"),
        instance: {
          driver: ProviderDriverKind.make("claudeAgent"),
          config: { homePath: "~/.claude-work" },
        },
        primaryInstanceId: ProviderInstanceId.make("claudeAgent"),
      }),
    ).toEqual({
      driver: "claudeAgent",
      accountOf: "claudeAgent",
      config: { homePath: "", accountHomePath: "~/.claude-work" },
    });
  });

  it("defaults the extra account's home to its own folder", () => {
    expect(
      claudeExtraAccountInstance({
        instanceId: ProviderInstanceId.make("claudeAgent_work"),
        instance: { driver: ProviderDriverKind.make("claudeAgent") },
        primaryInstanceId: ProviderInstanceId.make("claudeAgent"),
      }).config,
    ).toEqual({ homePath: "", accountHomePath: "~/.cajucode/claude-accounts/claudeAgent_work" });
  });
});

describe("buildProviderInstanceOverridePatch", () => {
  const projectId = ProjectId.make("project-a");
  const instanceId = ProviderInstanceId.make("codex_work");

  it("writes the same choice to every checkout of the project", () => {
    const siblingId = ProjectId.make("project-a-worktree");
    const settings: Pick<ServerSettings, "projectSettingsOverrides"> = {
      projectSettingsOverrides: {
        [siblingId]: { newWorktreesStartFromOrigin: true },
      },
    };

    expect(
      buildProviderInstanceOverridePatch(settings, [projectId, siblingId], instanceId, false),
    ).toEqual({
      [projectId]: { providerInstances: { [instanceId]: { enabled: false } } },
      [siblingId]: {
        newWorktreesStartFromOrigin: true,
        providerInstances: { [instanceId]: { enabled: false } },
      },
    });
  });

  it("resets the only override by clearing the whole project entry", () => {
    const settings: Pick<ServerSettings, "projectSettingsOverrides"> = {
      projectSettingsOverrides: {
        [projectId]: { providerInstances: { [instanceId]: { enabled: true } } },
      },
    };

    expect(
      buildProviderInstanceOverridePatch(settings, [projectId], instanceId, undefined),
    ).toEqual({ [projectId]: null });
  });

  it("sends providerInstances: {} explicitly when clearing the last instance override leaves other keys", () => {
    const settings: Pick<ServerSettings, "projectSettingsOverrides"> = {
      projectSettingsOverrides: {
        [projectId]: {
          newWorktreesStartFromOrigin: true,
          providerInstances: { [instanceId]: { enabled: true } },
        },
      },
    };

    expect(
      buildProviderInstanceOverridePatch(settings, [projectId], instanceId, undefined),
    ).toEqual({
      [projectId]: { newWorktreesStartFromOrigin: true, providerInstances: {} },
    });
  });
});

describe("remote operate access", () => {
  it("does not treat the old orchestration grant as provider management", () => {
    expect(
      resolveRemoteOperateAccess({
        session: {
          authenticated: true,
          scopes: ["orchestration:operate"],
          auth: { serverUpdateScope: "environment:maintain" },
        },
        isPending: false,
        hasError: false,
      }),
    ).toBe("denied");
  });

  it("accepts the orchestration grant from a server that predates providers:manage", () => {
    expect(
      resolveRemoteOperateAccess({
        session: { authenticated: true, scopes: ["orchestration:operate"], auth: {} },
        isPending: false,
        hasError: false,
      }),
    ).toBe("granted");
  });
  it("derives access from the environment session's granted scopes", () => {
    expect(
      resolveRemoteOperateAccess({
        session: { authenticated: true, scopes: [AuthProvidersManageScope] },
        isPending: false,
        hasError: false,
      }),
    ).toBe("granted");
    expect(
      resolveRemoteOperateAccess({
        session: { authenticated: true, scopes: ["orchestration:read"] },
        isPending: false,
        hasError: false,
      }),
    ).toBe("denied");
    expect(
      resolveRemoteOperateAccess({
        session: { authenticated: false },
        isPending: false,
        hasError: false,
      }),
    ).toBe("denied");
  });
});
