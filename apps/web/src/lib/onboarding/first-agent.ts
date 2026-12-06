import type { ResourceState } from "@/lib/resource-state";

/**
 * Whether the workspace asks for a first agent before it opens. Only the desktop app can set up
 * an agent, so other clients never ask. A catalog that is loading or failed does not ask either,
 * so a slow or broken read never blocks the workspace.
 */
export function needsFirstAgent(
  desktop: boolean,
  catalog: ResourceState<{ agents: readonly unknown[] }>,
) {
  return desktop && catalog.status === "ready" && catalog.data?.agents.length === 0;
}
