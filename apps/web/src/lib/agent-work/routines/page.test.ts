import type { AgentRoutineView } from "@substrate/contracts/agent-work";

import { routinePage } from "./page";
import { expect, test } from "bun:test";

const routines: AgentRoutineView[] = Array.from({ length: 25 }, (_, index) => ({
  id: String(index),
  name: `Routine ${String(index).padStart(2, "0")}`,
  prompt: index === 24 ? "Find this report" : "Daily work",
  enabled: index < 9,
  revision: 1,
  approvedRevision: 1,
  nextFireAt: null,
  expiresAt: null,
  maxRuns: null,
  runsStarted: 0,
  userAgentId: "agent",
  cron: "0 9 * * *",
  timezone: "UTC",
  destination: { conversationId: "dm", threadId: null },
  catchUp: "latest",
  lastFiredAt: null,
  createdAt: "2026-12-01T00:00:00Z",
}));

test("pages across routine groups without losing or repeating a schedule", () => {
  const first = routinePage(routines, { now: 0, pageIndex: 0 });
  const second = routinePage(routines, { now: 0, pageIndex: 1 });
  const third = routinePage(routines, { now: 0, pageIndex: 2 });
  expect(first.groups.map(({ group, routines }) => [group, routines.length])).toEqual([
    ["active", 9],
    ["paused", 1],
  ]);
  expect(second.groups.map(({ group, routines }) => [group, routines.length])).toEqual([
    ["paused", 10],
  ]);
  expect(third.groups.flatMap(({ routines }) => routines.map(({ id }) => id))).toEqual([
    "20",
    "21",
    "22",
    "23",
    "24",
  ]);
  expect(first.total).toBe(25);
  expect(first.pageCount).toBe(3);
});

test("filters before paging and clamps a page after its routines disappear", () => {
  const result = routinePage(routines, { now: 0, query: "report", pageIndex: 2 });
  expect(result.pageIndex).toBe(0);
  expect(result.total).toBe(1);
  expect(result.groups.flatMap(({ routines }) => routines.map(({ id }) => id))).toEqual(["24"]);
  expect(routinePage([], { now: 0, pageIndex: 2 }).groups).toEqual([]);
});
