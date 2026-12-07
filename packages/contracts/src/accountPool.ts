import type { ProviderInstanceId } from "./providerInstance.ts";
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

export function isAccountPoolMember(
  providers: ReadonlyArray<PoolProvider>,
  instanceId: ProviderInstanceId,
): boolean {
  return resolveAccountPoolPrimaryId(providers, instanceId) !== instanceId;
}
