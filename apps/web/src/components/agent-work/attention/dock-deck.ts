import { createContext, useLayoutEffect, useRef } from "react";

import { dockAgent, type DockEntry } from "./dock-entries";
import { easeOut, reducedMotion } from "@/components/motion/motion";
import { Equivalence } from "effect";

export const DecisionActionTarget = createContext<HTMLElement | null>(null);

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

export function visitedDockEntries(deck: DockDeckState, entries: readonly DockEntry[]) {
  if (!deck.visited.length || !entries.length) return [];
  const visited = new Set(deck.visited);
  return entries.filter((entry) => visited.has(entry.id));
}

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

export function decisionPage(group: AgentDecisionDeck | undefined, id: string | null | undefined) {
  const entries = group?.entries ?? [];
  const position = entries.findIndex((entry) => entry.id === id);
  return {
    position,
    selected: entries[position],
    previous: entries[position - 1],
    next: position < 0 ? undefined : entries[position + 1],
  };
}

export function useDecisionFade(active: boolean) {
  const content = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    if (!active || !content.current) return;
    const animation = content.current.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: reducedMotion() ? 80 : 150,
      easing: easeOut(),
    });
    return () => animation.cancel();
  }, [active]);
  return content;
}

const sameIds = Equivalence.Array(Equivalence.String);

/** Only surviving rail rows move; new agents and decision counts never animate. */
export function useAgentRailMotion(ids: readonly string[]) {
  const rail = useRef<HTMLUListElement>(null);
  const previous = useRef<{ ids: string[]; tops: Map<string, number> } | null>(null);
  const rowIds = [...ids];
  const animations = useRef(new Map<HTMLElement, Animation>());
  useLayoutEffect(() => {
    const running = animations.current;
    return () => {
      for (const animation of running.values()) animation.cancel();
    };
  }, []);
  useLayoutEffect(() => {
    const list = rail.current;
    if (!list) return;
    const before = previous.current;
    if (before && sameIds(before.ids, rowIds)) return;
    const tops = new Map<string, number>();
    const gentle = reducedMotion();
    const running = animations.current;
    const nodes = [...list.children];
    for (const [node, animation] of running) {
      if (!nodes.includes(node)) {
        animation.cancel();
        running.delete(node);
      }
    }
    nodes.forEach((node, index) => {
      if (!(node instanceof HTMLElement)) return;
      const id = rowIds[index]!;
      const top = node.offsetTop;
      tops.set(id, top);
      const old = before?.tops.get(id);
      const translateY = getComputedStyle(node).translate.split(/\s+/)[1];
      const remaining = translateY === undefined ? 0 : Number.parseFloat(translateY) || 0;
      running.get(node)?.cancel();
      running.delete(node);
      if (gentle || old === undefined || old + remaining === top) return;
      const animation = node.animate(
        [{ translate: `0 ${old + remaining - top}px` }, { translate: "0 0" }],
        { duration: 150, easing: easeOut() },
      );
      running.set(node, animation);
      const finish = () => {
        if (running.get(node) === animation) running.delete(node);
      };
      void animation.finished.then(finish, finish);
    });
    previous.current = { ids: rowIds, tops };
  });
  return rail;
}
