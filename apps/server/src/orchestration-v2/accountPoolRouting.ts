import {
  accountPoolInstanceIds,
  type ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";

/**
 * How much of its limits an account has used for `model`, or null when it cannot take a turn now:
 * not ready, signed out, lacking the model, or at its limit.
 */
export function accountUsageScore(
  provider: ServerProvider,
  model: string,
  nowMs: number,
): number | null {
  if (
    !provider.enabled ||
    !provider.installed ||
    provider.status !== "ready" ||
    provider.availability === "unavailable" ||
    provider.auth.status === "unauthenticated" ||
    !provider.models.some((candidate) => candidate.slug === model)
  ) {
    return null;
  }
  let used = 0;
  for (const window of provider.usageLimits?.windows ?? []) {
    if (window.modelIds !== undefined && !window.modelIds.includes(model)) continue;
    if (window.resetsAt !== undefined && Date.parse(window.resetsAt) <= nowMs) continue;
    used = Math.max(used, window.usedPercent);
  }
  if (used >= 100 || provider.usageLimits?.zeroSpendCap === true) return null;
  return used;
}

/**
 * The account of the requested pool that runs a turn: the current one while it can still take
 * turns, otherwise the one with the most room left. A request outside any pool is kept as it is.
 */
export function pickPoolAccount(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly requested: ProviderInstanceId;
  readonly current: ProviderInstanceId | null;
  readonly model: string;
  readonly nowMs: number;
}): ProviderInstanceId {
  const ids = accountPoolInstanceIds(input.providers, input.requested);
  if (ids.length <= 1) return input.requested;
  const usageOf = (instanceId: ProviderInstanceId) => {
    const provider = input.providers.find((candidate) => candidate.instanceId === instanceId);
    return provider === undefined ? null : accountUsageScore(provider, input.model, input.nowMs);
  };
  const currentInPool = input.current !== null && ids.includes(input.current);
  if (input.current !== null && currentInPool && usageOf(input.current) !== null) {
    return input.current;
  }
  let best: { readonly instanceId: ProviderInstanceId; readonly used: number } | null = null;
  for (const instanceId of ids) {
    const used = usageOf(instanceId);
    if (used !== null && (best === null || used < best.used)) best = { instanceId, used };
  }
  if (best !== null) return best.instanceId;
  return currentInPool && input.current !== null ? input.current : input.requested;
}
