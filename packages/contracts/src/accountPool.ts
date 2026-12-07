import type { ProviderInstanceConfig, ProviderInstanceId } from "./providerInstance.ts";
import type { ServerProvider } from "./server.ts";

type PoolProvider = Pick<ServerProvider, "instanceId" | "driver" | "enabled" | "accountOf">;

const findProvider = (providers: ReadonlyArray<PoolProvider>, instanceId: ProviderInstanceId) =>
  providers.find((provider) => provider.instanceId === instanceId);

/** The pool primary for a member whose primary exists, is enabled, is the same driver and is not itself a member; otherwise the id itself. */
export function resolveAccountPoolPrimaryId(
  providers: ReadonlyArray<PoolProvider>,
  instanceId: ProviderInstanceId,
): ProviderInstanceId {
  const member = findProvider(providers, instanceId);
  if (member?.accountOf === undefined) return instanceId;
  const primary = findProvider(providers, member.accountOf);
  return primary !== undefined &&
    primary.enabled &&
    primary.driver === member.driver &&
    primary.accountOf === undefined
    ? member.accountOf
    : instanceId;
}

/** Primary first, then its valid members (in providers order). A provider with no pool returns [instanceId]. */
export function accountPoolInstanceIds(
  providers: ReadonlyArray<PoolProvider>,
  instanceId: ProviderInstanceId,
): ReadonlyArray<ProviderInstanceId> {
  const primaryId = resolveAccountPoolPrimaryId(providers, instanceId);
  const primary = findProvider(providers, primaryId);
  if (primary === undefined || !primary.enabled || primary.accountOf !== undefined) {
    return [primaryId];
  }
  const members = providers
    .filter(
      (provider) =>
        provider.accountOf === primaryId && provider.enabled && provider.driver === primary.driver,
    )
    .map((provider) => provider.instanceId);
  return [primaryId, ...members];
}

/** Whether an account can run a turn at all (for `model`, when given), whatever its limits. */
export function canPoolAccountRun(
  provider: Pick<
    ServerProvider,
    "enabled" | "installed" | "status" | "availability" | "auth" | "models"
  >,
  model?: string,
): boolean {
  return (
    provider.enabled &&
    provider.installed &&
    provider.status === "ready" &&
    provider.availability !== "unavailable" &&
    provider.auth.status !== "unauthenticated" &&
    (model === undefined || provider.models.some((candidate) => candidate.slug === model))
  );
}

export function isAccountPoolMember(
  providers: ReadonlyArray<PoolProvider>,
  instanceId: ProviderInstanceId,
): boolean {
  return resolveAccountPoolPrimaryId(providers, instanceId) !== instanceId;
}

/** The lowest free `claudeAgent_<n>` id number for a new extra Claude account, counting from 2. */
export function nextClaudeAccountNumber(takenInstanceIds: ReadonlySet<string>): number {
  let accountNumber = 2;
  while (takenInstanceIds.has(`claudeAgent_${accountNumber}`)) accountNumber += 1;
  return accountNumber;
}

/**
 * An existing Claude instance becomes an extra account of the primary. It keeps its own home folder
 * as the account's home, and the shared home now comes from the primary.
 */
export function claudeExtraAccountInstance(input: {
  readonly instanceId: ProviderInstanceId;
  readonly instance: ProviderInstanceConfig;
  readonly primaryInstanceId: ProviderInstanceId;
}): ProviderInstanceConfig {
  const config =
    input.instance.config !== null && typeof input.instance.config === "object"
      ? (input.instance.config as Record<string, unknown>)
      : {};
  const accountHomePath =
    trimmedConfigString(config.accountHomePath) ||
    trimmedConfigString(config.homePath) ||
    `~/.cajucode/claude-accounts/${input.instanceId}`;
  return {
    ...input.instance,
    accountOf: input.primaryInstanceId,
    config: { ...config, homePath: "", accountHomePath },
  };
}

function trimmedConfigString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** An extra account made its own provider again: it signs in from the home it already has. */
export function standaloneClaudeAccountInstance(
  instance: ProviderInstanceConfig,
): ProviderInstanceConfig {
  const { accountOf: _accountOf, ...standalone } = instance;
  const config =
    standalone.config !== null && typeof standalone.config === "object"
      ? (standalone.config as Record<string, unknown>)
      : {};
  const { accountHomePath: _accountHomePath, ...rest } = config;
  const homePath =
    trimmedConfigString(config.homePath) || trimmedConfigString(config.accountHomePath);
  const nextConfig = homePath ? { ...rest, homePath } : rest;
  const { config: _config, ...withoutConfig } = standalone;
  return Object.keys(nextConfig).length > 0
    ? { ...withoutConfig, config: nextConfig }
    : withoutConfig;
}
