import {
  apiProtocol,
  createCompatibilityFetch,
  supportsApiProtocol,
  type CompatibilityPolicy,
} from "@substrate/contracts/compatibility";

/** Background requests belong to this worker's build, not to any one open page. */
export function createWorkerCompatibility(
  fetcher: typeof fetch,
  notify: (policy: CompatibilityPolicy) => void,
) {
  let blocked: CompatibilityPolicy | null = null;
  return {
    isBlocked: () => blocked !== null,
    observe(policy: CompatibilityPolicy) {
      if (!supportsApiProtocol(policy, apiProtocol)) blocked = policy;
    },
    confirm(policy: CompatibilityPolicy) {
      if (supportsApiProtocol(policy, apiProtocol)) blocked = null;
    },
    fetch: createCompatibilityFetch(fetcher, {
      blocked: () => blocked,
      onIncompatible: (policy) => {
        blocked = policy;
        notify(policy);
      },
    }),
  };
}
