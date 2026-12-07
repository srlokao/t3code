import { msg } from "gt-react-native";
import {
  deriveAvailableInstanceId,
  deriveInstanceId,
} from "@t3tools/client-runtime/provider-instance-ids";
import {
  claudeExtraAccountInstance,
  defaultInstanceIdForDriver,
  isAccountPoolMember,
  nextClaudeAccountNumber,
  resolveAccountPoolPrimaryId,
  standaloneClaudeAccountInstance,
  isManagedSettingPath,
  ProviderDriverKind,
  ProviderInstanceId,
  type ManagedPolicySummary,
  type ProviderInstanceConfig,
  type ProviderInstanceMutation,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";

import { m } from "../../i18n/messages";

export const CLAUDE_DRIVER = ProviderDriverKind.make("claudeAgent");
export const DEFAULT_CLAUDE_INSTANCE_ID = defaultInstanceIdForDriver(CLAUDE_DRIVER);

export interface ClaudeAccountDraft {
  readonly name: string;
  readonly configDir: string;
}

function configRecord(instance: ProviderInstanceConfig | undefined): Record<string, unknown> {
  const config = instance?.config;
  return config !== null && typeof config === "object" ? (config as Record<string, unknown>) : {};
}

export function claudeConfigDir(instance: ProviderInstanceConfig | undefined): string {
  const homePath = configRecord(instance).homePath;
  return typeof homePath === "string" ? homePath : "";
}

/** Adds a Claude instance (`instanceId` null) or edits one, keeping every field the form doesn't show. */
export function planClaudeAccountSave(input: {
  readonly providerInstances: ServerSettings["providerInstances"];
  readonly policy: ManagedPolicySummary | undefined;
  readonly instanceId: ProviderInstanceId | null;
  readonly draft: ClaudeAccountDraft;
}): { readonly mutation: ProviderInstanceMutation } | { readonly error: string } {
  const name = input.draft.name.trim();
  const configDir = input.draft.configDir.trim();
  const adding = input.instanceId === null;
  if (adding && name.length === 0) return { error: m(msg("Enter a name for this account.")) };
  if (adding && configDir.length === 0) {
    return {
      error: m(
        msg`Enter the ${{ provider: "Claude" }} config folder this account is signed in with.`,
      ),
    };
  }
  const instanceId =
    input.instanceId ??
    ProviderInstanceId.make(
      deriveAvailableInstanceId(
        (label) => deriveInstanceId(CLAUDE_DRIVER, label) || CLAUDE_DRIVER,
        name,
        new Set([DEFAULT_CLAUDE_INSTANCE_ID, ...Object.keys(input.providerInstances)]),
      ),
    );
  if (input.policy && isManagedSettingPath(input.policy, `providerInstances.${instanceId}`)) {
    return {
      error: m(msg`Managed by ${{ organization: input.policy.organization }}.`),
    };
  }
  const current: ProviderInstanceConfig = Object.hasOwn(input.providerInstances, instanceId)
    ? input.providerInstances[instanceId]!
    : { driver: CLAUDE_DRIVER };
  const { displayName: _displayName, config: _config, ...rest } = current;
  const { homePath: _homePath, ...config } = configRecord(current);
  const nextConfig = configDir ? { ...config, homePath: configDir } : config;
  const instance: ProviderInstanceConfig = {
    ...rest,
    ...(adding ? { enabled: true } : {}),
    ...(name ? { displayName: name } : {}),
    ...(Object.keys(nextConfig).length > 0 ? { config: nextConfig } : {}),
  };
  return {
    mutation: { operation: adding ? "create" : "upsert", instanceId, instance },
  };
}

/** Providers with each pool's extra accounts right after their primary, as one group. */
export function groupAccountPools(
  providers: ReadonlyArray<ServerProvider>,
): ReadonlyArray<{ readonly provider: ServerProvider; readonly accountOf: ServerProvider | null }> {
  const byId = new Map(providers.map((provider) => [provider.instanceId, provider]));
  return providers
    .filter((provider) => !isAccountPoolMember(providers, provider.instanceId))
    .flatMap((primary) => [
      { provider: primary, accountOf: null },
      ...providers
        .filter(
          (provider) =>
            provider !== primary &&
            resolveAccountPoolPrimaryId(providers, provider.instanceId) === primary.instanceId,
        )
        .map((provider) => ({ provider, accountOf: byId.get(primary.instanceId) ?? null })),
    ]);
}

/** A new extra account of `primaryInstanceId`, on its own home; it signs in from the account row. */
export function planClaudePoolAccount(input: {
  readonly providerInstances: ServerSettings["providerInstances"];
  readonly providers: ReadonlyArray<Pick<ServerProvider, "instanceId">>;
  readonly primaryInstanceId: ProviderInstanceId;
}): ProviderInstanceMutation {
  const accountNumber = nextClaudeAccountNumber(
    new Set([
      ...Object.keys(input.providerInstances),
      ...input.providers.map((provider) => provider.instanceId),
    ]),
  );
  const instanceId = ProviderInstanceId.make(`claudeAgent_${accountNumber}`);
  return {
    operation: "create",
    instanceId,
    instance: {
      driver: CLAUDE_DRIVER,
      enabled: true,
      displayName: `Claude ${accountNumber}`,
      accountOf: input.primaryInstanceId,
      config: { accountHomePath: `~/.cajucode/claude-accounts/${instanceId}` },
    },
  };
}

/** Moves a Claude instance into the default Claude's pool (`join`) or out of its pool. */
export function planClaudePoolMembership(input: {
  readonly providerInstances: ServerSettings["providerInstances"];
  readonly instanceId: ProviderInstanceId;
  readonly join: boolean;
}): ProviderInstanceMutation {
  const current: ProviderInstanceConfig = Object.hasOwn(input.providerInstances, input.instanceId)
    ? input.providerInstances[input.instanceId]!
    : { driver: CLAUDE_DRIVER };
  return {
    operation: "upsert",
    instanceId: input.instanceId,
    instance: input.join
      ? claudeExtraAccountInstance({
          instanceId: input.instanceId,
          instance: current,
          primaryInstanceId: DEFAULT_CLAUDE_INSTANCE_ID,
        })
      : standaloneClaudeAccountInstance(current),
  };
}
