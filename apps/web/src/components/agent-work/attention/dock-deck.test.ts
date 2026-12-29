import {
  adjacentDecision,
  dockDeckGroups,
  emptyDockDeck,
  openDockDeck,
  reconcileDockDeck,
  selectDeckEntry,
  visitedDockEntries,
} from "./dock-deck";
import type { DockEntry } from "./dock-entries";
import { request } from "@/lib/agent-work/test-support";
import { expect, test } from "bun:test";

function decision(id: string, agentId: string, name: string): DockEntry {
  return {
    id,
    kind: "request",
    subject: id,
    group: "Approvals",
    createdAt: "2026-11-01T10:00:00Z",
    request: request({
      id,
      userAgentId: agentId,
      agent: { actorId: agentId, name, avatar: "100000", provider: null },
    }),
  };
}

const atlasFirst = decision("atlas-first", "atlas", "Atlas");
const atlasSecond = decision("atlas-second", "atlas", "Atlas");
const scout = decision("scout-first", "scout", "Scout");
const entries = [scout, atlasFirst, atlasSecond];

test("the rail groups by agent identity and keeps each agent's decision order", () => {
  const groups = dockDeckGroups(entries);
  expect(groups.map((group) => [group.id, group.entries.map((entry) => entry.id)])).toEqual([
    ["atlas", ["atlas-first", "atlas-second"]],
    ["scout", ["scout-first"]],
  ]);
  const sameName = dockDeckGroups([atlasFirst, decision("other", "other-atlas", "Atlas")]);
  expect(sameName).toHaveLength(2);
});

test("flipping stays within the agent and stops at either end", () => {
  const [atlas] = dockDeckGroups(entries);
  expect(adjacentDecision(atlas, atlasFirst.id, 1)?.id).toBe(atlasSecond.id);
  expect(adjacentDecision(atlas, atlasSecond.id, -1)?.id).toBe(atlasFirst.id);
  expect(adjacentDecision(atlas, atlasFirst.id, -1)).toBeUndefined();
  expect(adjacentDecision(atlas, atlasSecond.id, 1)).toBeUndefined();
});

test("switching agents remembers each page and only mounts decisions the user visited", () => {
  const first = openDockDeck(emptyDockDeck, dockDeckGroups(entries));
  const second = selectDeckEntry(first, atlasSecond);
  const other = selectDeckEntry(second, scout);
  const returned = openDockDeck({ ...other, agentId: "atlas" }, dockDeckGroups(entries));
  expect(returned.pages.atlas).toBe(atlasSecond.id);
  expect(returned.visited).toEqual([atlasFirst.id, atlasSecond.id, scout.id]);
});

test("the dock keeps visited forms in inbox order without rescanning visit history", () => {
  const inbox = Array.from({ length: 60 }, (_, i) => decision(`${i}`, "atlas", "Atlas"));
  const expected = inbox.filter((_, i) => i % 3 === 0);
  let reads = 0;
  const visited = new Proxy(["resolved", ...expected.map((entry) => entry.id).reverse()], {
    get(target, key) {
      if (typeof key === "string" && /^\d+$/.test(key)) reads++;
      return Reflect.get(target, key);
    },
  });
  expect(visitedDockEntries({ ...emptyDockDeck, visited }, inbox)).toEqual(expected);
  expect(reads).toBeLessThanOrEqual(visited.length);
});

test("remote resolution removes the old form without advancing to another approval", () => {
  const state = selectDeckEntry(emptyDockDeck, atlasFirst);
  const resolved = reconcileDockDeck(state, [atlasSecond, scout]);
  expect(resolved.agentId).toBe("atlas");
  expect(resolved.pages.atlas).toBeNull();
  expect(resolved.visited).toEqual([]);
  expect(openDockDeck(resolved, dockDeckGroups([atlasSecond, scout])).pages.atlas).toBe(
    atlasSecond.id,
  );
  expect(reconcileDockDeck(resolved, [])).toBe(emptyDockDeck);
});
