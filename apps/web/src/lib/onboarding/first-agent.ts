import type { ResourceState } from "@/lib/resource-state";

/**
 * Whether the workspace asks for a first agent before it opens. Only the desktop app can set up
 * an agent, so other clients never ask. An internal agent or an external assistant is enough.
 * Both lists must be loaded and empty: a list that is loading or failed does not ask, so a slow
 * or broken read never blocks the workspace or flashes the setup.
 */
export function needsFirstAgent(
  desktop: boolean,
  agents: ResourceState<{ agents: readonly object[] }>,
  assistants: ResourceState<{ assistants: readonly object[] }>,
) {
  return (
    desktop &&
    agents.status === "ready" &&
    assistants.status === "ready" &&
    agents.data?.agents.length === 0 &&
    assistants.data?.assistants.length === 0
  );
}
