import {
  apiProtocol,
  compatibilityPath,
  compatibilityPolicy,
  compatibilityPolicySchema,
  createCompatibilityFetch,
  supportsApiProtocol,
  type CompatibilityPolicy,
} from "@substrate/contracts/compatibility";

export type CompatibilityState =
  | { status: "checking" | "unavailable" }
  | { status: "compatible" | "incompatible"; policy: CompatibilityPolicy };

export function createCompatibilityController(
  fetcher: Parameters<typeof createCompatibilityFetch>[0],
  options: {
    onIncompatible?: (policy: CompatibilityPolicy) => void;
    readPolicy?: (explicit: boolean) => Promise<CompatibilityPolicy>;
  } = {},
) {
  let state: CompatibilityState = { status: "checking" };
  let revision = 0;
  let checkGeneration = 0;
  let pending: Promise<void> | undefined;
  let pendingExplicit = false;
  const listeners = new Set<() => void>();
  const publish = (next: CompatibilityState) => {
    if (state.status === "compatible" && next.status === "compatible") {
      const previous = state.policy.supportedProtocols;
      const protocols = next.policy.supportedProtocols;
      if (previous.length === protocols.length && previous.every((id, i) => id === protocols[i]))
        return;
    }
    state = next;
    listeners.forEach((listener) => listener());
  };
  const block = (policy: CompatibilityPolicy) => {
    revision++;
    publish({ status: "incompatible", policy });
  };
  const check = (explicit = false): Promise<void> => {
    // Wake events share one request. An explicit recovery must not inherit an older check.
    if (pending && (!explicit || pendingExplicit)) return pending;
    const started = revision;
    const generation = ++checkGeneration;
    pendingExplicit = explicit;
    const request = (async () => {
      try {
        let policy: CompatibilityPolicy;
        if (options.readPolicy) policy = await options.readPolicy(explicit);
        else {
          const response = await fetcher(compatibilityPath, {
            cache: "no-store",
            credentials: "omit",
            headers: { Accept: "application/json" },
            signal: AbortSignal.timeout(10_000),
          });
          if (!response.ok) throw new Error("Compatibility check failed");
          policy = compatibilityPolicySchema.parse(await response.json());
        }
        if (started !== revision || generation !== checkGeneration) return;
        if (!supportsApiProtocol(policy, apiProtocol)) block(policy);
        else if (state.status !== "incompatible" || explicit)
          publish({ status: "compatible", policy });
      } catch {
        // A network failure is not evidence that the app is outdated.
        if (started !== revision || generation !== checkGeneration) return;
        if (state.status !== "incompatible" && state.status !== "compatible")
          publish({ status: "unavailable" });
      }
    })();
    pending = request;
    void request.finally(() => {
      if (pending === request) pending = undefined;
    });
    return request;
  };
  return {
    getSnapshot: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    check,
    block,
    wrap: (transport: typeof fetch) =>
      createCompatibilityFetch(transport, {
        onIncompatible: (policy) => {
          block(policy);
          options.onIncompatible?.(policy);
        },
        blocked: () => {
          if (state.status === "compatible") return null;
          if (state.status === "incompatible") return state.policy;
          return compatibilityPolicy;
        },
      }),
  };
}
