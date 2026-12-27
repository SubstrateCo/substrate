import type { AgentRoutineView } from "@substrate/contracts/agent-work";

import { groupRoutines } from "./groups";
import { expect, test } from "bun:test";

const now = Date.parse("2026-11-26T08:00:00Z");

function routine(name: string, fields: Partial<AgentRoutineView> = {}): AgentRoutineView {
  return {
    id: name,
    userAgentId: "agent",
    name,
    prompt: `Run ${name}`,
    cron: "0 9 * * *",
    timezone: "UTC",
    revision: 1,
    approvedRevision: 1,
    destination: { conversationId: "dm", threadId: null },
    catchUp: "latest",
    enabled: true,
    expiresAt: null,
    maxRuns: null,
    runsStarted: 0,
    nextFireAt: "2026-11-26T09:00:00Z",
    lastFiredAt: null,
    createdAt: "2026-11-01T00:00:00Z",
    ...fields,
  };
}

const unapproved = routine("Agent wrote this", {
  revision: 2,
  approvedRevision: 1,
  enabled: false,
});
const soonLater = routine("Inbox digest", { nextFireAt: "2026-11-26T12:00:00Z" });
const soonFirst = routine("Standup", { nextFireAt: "2026-11-26T08:30:00Z" });
const later = routine("Vendor review", { nextFireAt: "2026-12-01T10:00:00Z" });
const paused = routine("Old report", { enabled: false, nextFireAt: null });
const all = [later, paused, soonLater, unapproved, soonFirst];

test("groups routines by what needs the owner, then by when they run next", () => {
  expect(
    groupRoutines(all, { now }).map(({ group, routines }) => [group, routines.map((r) => r.name)]),
  ).toEqual([
    ["needsYou", ["Agent wrote this"]],
    ["soon", ["Standup", "Inbox digest"]],
    ["later", ["Vendor review"]],
    ["paused", ["Old report"]],
  ]);
});

test("the search matches the prompt independently of the name", () => {
  const groups = groupRoutines([routine("Morning summary", { prompt: "Write the inbox DIGEST" })], {
    now,
    query: "digest",
  });
  expect(groups.map(({ routines }) => routines.map((r) => r.name))).toEqual([["Morning summary"]]);
});

test("the active filter excludes a matching paused routine", () => {
  const groups = groupRoutines(
    [soonLater, routine("Paused digest", { enabled: false, nextFireAt: null })],
    { now, filter: "active", query: "DIGEST" },
  );
  expect(groups).toEqual([{ group: "soon", routines: [soonLater] }]);
});

test("ended routines are separate from active, paused, and approval groups", () => {
  const ended = [
    routine("Expired", { expiresAt: new Date(now).toISOString(), approvedRevision: null }),
    routine("All runs started", { maxRuns: 5, runsStarted: 5, enabled: false }),
  ];
  expect(groupRoutines(ended, { now })).toEqual([
    { group: "ended", routines: [...ended].reverse() },
  ]);
  for (const filter of ["active", "paused", "needsYou"] as const)
    expect(groupRoutines(ended, { now, filter })).toEqual([]);
});
