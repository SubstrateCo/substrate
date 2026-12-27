import {
  apiProtocol,
  compatibilityPath,
  compatibilityPolicySchema,
  sameCompatibilityPolicy,
  supportsApiProtocol,
  type CompatibilityPolicy,
} from "@substrate/contracts/compatibility";
import type { DesktopCompatibilityState } from "@substrate/contracts/desktop/compatibility-ipc";

/** A mismatch is process-wide. Only a fresh policy check can release the block. */
export function createDesktopCompatibility(options: {
  backend: string;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  changed: (state: DesktopCompatibilityState) => void;
  suspend: () => Promise<void>;
}) {
  let state: DesktopCompatibilityState = { status: "unknown" };
  let generation = 0;
  let stopping: Promise<void> | undefined;
  let suspensionRequired = false;
  let checking: Promise<DesktopCompatibilityState> | undefined;
  function suspend() {
    if (stopping) return;
    suspensionRequired = true;
    stopping = options.suspend();
    void stopping.catch((error) => {
      stopping = undefined;
      console.error(error);
    });
  }
  function block(next: CompatibilityPolicy) {
    generation++;
    if (state.status === "blocked") return;
    state = { status: "blocked", policy: next };
    options.changed(state);
    suspend();
  }
  return {
    get: () => state,
    blocked: () => (state.status === "blocked" ? state.policy : null),
    available: () => state.status === "compatible",
    block,
    invalidate() {
      generation++;
      if (state.status === "blocked") return;
      state = { status: "unknown" };
      options.changed(state);
      suspend();
    },
    check() {
      checking ??= (async () => {
        const began = generation;
        try {
          const response = await options.fetch(new URL(compatibilityPath, options.backend).href, {
            cache: "no-store",
            signal: AbortSignal.timeout(10_000),
          });
          if (!response.ok) throw new Error("Compatibility check failed.");
          const next = compatibilityPolicySchema.parse(await response.json());
          if (!supportsApiProtocol(next, apiProtocol)) block(next);
          else {
            if (suspensionRequired) suspend();
            await stopping;
            if (began !== generation) return state;
            stopping = undefined;
            suspensionRequired = false;
            if (state.status === "compatible" && sameCompatibilityPolicy(state.policy, next))
              return state;
            state = { status: "compatible", policy: next };
            options.changed(state);
          }
        } catch {
          if (state.status !== "blocked") {
            state = { status: "unreachable" };
            options.changed(state);
            suspend();
          }
        }
        return state;
      })().finally(() => {
        checking = undefined;
      });
      return checking;
    },
  };
}
