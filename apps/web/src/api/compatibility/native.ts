import type { DesktopCompatibilityAPI } from "@substrate/contracts/desktop/compatibility-ipc";

export async function readDesktopPolicy(
  bridge: Pick<DesktopCompatibilityAPI, "get" | "check">,
  explicit: boolean,
  initial = false,
) {
  const current = explicit ? undefined : await bridge.get();
  const reuse = current?.status === "blocked" || (initial && current?.status === "compatible");
  const state = reuse ? current : await bridge.check();
  if (state.status !== "compatible" && state.status !== "blocked")
    throw new Error("Compatibility check unavailable");
  return state.policy;
}
