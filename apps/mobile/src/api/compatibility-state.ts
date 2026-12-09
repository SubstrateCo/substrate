import {
  apiProtocol,
  compatibilityPath,
  compatibilityPolicySchema,
  createCompatibilityFetch,
  supportsApiProtocol,
  type CompatibilityPolicy,
} from "@substrate/contracts/compatibility";

import type { Fetch } from "./transport";

export class CompatibilityBlockedError extends Error {
  constructor() {
    super("Check app compatibility before continuing.");
  }
}

export interface CompatibilityState {
  status: "checking" | "ready" | "unreachable" | "incompatible";
  checking: boolean;
}

export function createMobileCompatibility(baseURL: string, fetcher: Fetch) {
  let state: CompatibilityState = { status: "checking", checking: true };
  let revision = 0;
  let pending: Promise<void> | undefined;
  const listeners = new Set<() => void>();
  const getSnapshot = () => state;
  const publish = (next: CompatibilityState) => {
    state = next;
    for (const listener of listeners) listener();
  };
  const incompatible = (_policy: CompatibilityPolicy) => {
    revision++;
    publish({ status: "incompatible", checking: false });
  };
  const stamped = createCompatibilityFetch(fetcher, {
    onIncompatible: incompatible,
  });
  const guarded: Fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input.toString(), baseURL);
    if (url.origin !== new URL(baseURL).origin || !url.pathname.startsWith("/api/"))
      throw new Error("Compatibility transport only accepts this server's API URLs.");
    if (state.status !== "ready") throw new CompatibilityBlockedError();
    const response = await stamped(input, init);
    // Do not let an older response replace private state after the gate closes.
    if (getSnapshot().status !== "ready" && response.status !== 409)
      throw new CompatibilityBlockedError();
    return response;
  };
  return {
    getSnapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    fetch: Object.assign(guarded, globalThis.fetch),
    incompatible,
    check(): Promise<void> {
      if (pending) return pending;
      const current = ++revision;
      publish({
        // A refresh must not tear down and reconnect a healthy runtime.
        status:
          state.status === "ready" || state.status === "incompatible" ? state.status : "checking",
        checking: true,
      });
      pending = (async () => {
        try {
          const response = await fetcher(new URL(compatibilityPath, baseURL), {
            cache: "no-store",
            credentials: "omit",
            redirect: "error",
            signal: AbortSignal.timeout(15_000),
          });
          if (!response.ok) throw new Error("Compatibility check failed.");
          const policy = compatibilityPolicySchema.parse(await response.json());
          if (current !== revision) return;
          publish({
            status: supportsApiProtocol(policy, apiProtocol) ? "ready" : "incompatible",
            checking: false,
          });
        } catch {
          if (current !== revision) return;
          publish({
            status: state.status === "incompatible" ? "incompatible" : "unreachable",
            checking: false,
          });
        }
      })().finally(() => {
        pending = undefined;
      });
      return pending;
    },
  };
}
