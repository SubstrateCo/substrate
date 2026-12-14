import { dockAgent, type DockEntry } from "./dock-entries";

export type AgentDecisionDeck = {
  id: string;
  name: string;
  entries: DockEntry[];
};

export type DockDeckState = {
  agentId: string | null;
  pages: Record<string, string | null>;
  visited: string[];
};

export type DeckTurn = { id: string; sequence: number; direction: -1 | 1 };

export const emptyDockDeck: DockDeckState = { agentId: null, pages: {}, visited: [] };

export function dockDeckGroups(entries: readonly DockEntry[]): AgentDecisionDeck[] {
  const groups = new Map<string, AgentDecisionDeck>();
  for (const entry of entries) {
    const agent = dockAgent(entry);
    const group = groups.get(agent.id);
    if (group) group.entries.push(entry);
    else groups.set(agent.id, { id: agent.id, name: agent.name, entries: [entry] });
  }
  return [...groups.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
  );
}

export function selectDeckEntry(state: DockDeckState, entry: DockEntry): DockDeckState {
  const agent = dockAgent(entry);
  return {
    agentId: agent.id,
    pages: { ...state.pages, [agent.id]: entry.id },
    visited: state.visited.includes(entry.id) ? state.visited : [...state.visited, entry.id],
  };
}

export function openDockDeck(state: DockDeckState, groups: readonly AgentDecisionDeck[]) {
  const group =
    groups.find((item) => item.id === state.agentId && item.entries.length) ?? groups.at(0);
  if (!group) return emptyDockDeck;
  const entry =
    group.entries.find((item) => item.id === state.pages[group.id]) ?? group.entries[0]!;
  return selectDeckEntry(state, entry);
}

/** A resolved page becomes a receipt, not the next approval under the pointer. */
export function reconcileDockDeck(
  state: DockDeckState,
  entries: readonly DockEntry[],
): DockDeckState {
  if (!entries.length) return emptyDockDeck;
  const ids = new Set(entries.map((entry) => entry.id));
  const visited = state.visited.filter((id) => ids.has(id));
  let changed = visited.length !== state.visited.length;
  const pages = Object.fromEntries(
    Object.entries(state.pages).map(([agentId, id]) => {
      if (!id || ids.has(id)) return [agentId, id];
      changed = true;
      return [agentId, null];
    }),
  );
  return changed ? { ...state, pages, visited } : state;
}

export function adjacentDecision(
  group: AgentDecisionDeck | undefined,
  id: string | null | undefined,
  direction: -1 | 1,
) {
  const index = group?.entries.findIndex((entry) => entry.id === id) ?? -1;
  return index < 0 ? undefined : group?.entries[index + direction];
}
