import type { AgentActivityView, AgentWorkSessionView } from "../../index";
import { item, request, turn } from "../test-support";
import {
  loadRoutinePage,
  nextRoutineCursor,
  routineActivity,
  routineOverviewEntries,
  visibleRoutineEntries,
} from "./activity";
import { describe, expect, test } from "bun:test";

function activity(fields: Partial<AgentActivityView> = {}): AgentActivityView {
  return {
    sessions: [],
    currentTurns: [],
    queue: [],
    subjects: {},
    turns: [],
    nextCursor: null,
    refreshInMs: null,
    ...fields,
  };
}

const session: AgentWorkSessionView = {
  id: "session",
  userAgentId: "agent",
  key: null,
  kind: "routine",
  origin: null,
  destination: null,
  status: "idle",
  resetGeneration: 0,
  resetReason: null,
  placeVisible: true,
  createdAt: "2026-11-08T10:00:00Z",
  updatedAt: "2026-11-08T10:00:00Z",
};

test("collects only routine work across agents and pages, newest first, without duplicate runs", () => {
  const running = turn({ id: "running", sessionKind: "routine" });
  const finished = turn({
    id: "finished",
    sessionKind: "routine",
    status: "completed",
    createdAt: "2026-11-07T10:00:00Z",
  });
  const result = routineActivity(
    [
      [
        {
          agentId: "one",
          activity: activity({
            currentTurns: [running, turn()],
            subjects: { running: "Inbox digest" },
          }),
        },
        { agentId: "two", activity: activity({ turns: [finished] }) },
      ],
      [{ agentId: "one", activity: activity({ turns: [running] }) }],
    ],
    [],
  );
  expect(result.map(({ agentId, entry }) => [agentId, entry.id, entry.group])).toEqual([
    ["one", "running", "Running"],
    ["two", "finished", "History"],
  ]);
  expect(result[0]?.entry.subject).toBe("Inbox digest");
});

test("keeps queued routines and open questions out of the running count", () => {
  const result = routineActivity(
    [
      [
        {
          agentId: "agent",
          activity: activity({
            sessions: [session, { ...session, id: "dm", kind: "dm" }],
            currentTurns: [turn({ sessionKind: "routine", status: "completed" })],
            queue: [
              {
                sessionId: "session",
                subject: "Morning digest",
                items: [item()],
                waitReason: "pickup",
                blockingTurnId: null,
              },
              {
                sessionId: "dm",
                subject: "Not a routine",
                items: [item({ id: "dm-item" })],
                waitReason: "pickup",
                blockingTurnId: null,
              },
            ],
          }),
        },
      ],
    ],
    [request()],
  );
  expect(result.map(({ entry }) => [entry.id, entry.group])).toEqual([
    ["turn", "Needs you"],
    ["item", "Waiting"],
  ]);
});

test("does not expose inaccessible routine subjects", () => {
  const result = routineActivity(
    [
      [
        {
          agentId: "agent",
          activity: activity({
            sessions: [{ ...session, placeVisible: false }],
            currentTurns: [turn({ sessionKind: "routine", placeVisible: false })],
            subjects: { turn: "Private routine name" },
            queue: [
              {
                sessionId: "session",
                subject: "Private queue name",
                items: [item()],
                waitReason: "pickup",
                blockingTurnId: null,
              },
            ],
          }),
        },
      ],
    ],
    [],
  );
  expect(result.map(({ entry }) => entry.subject)).toEqual([
    "A conversation you can’t open",
    "A conversation you can’t open",
  ]);
});

test("the first routine page loads every agent from the start; later pages only agents with more", async () => {
  const calls: string[] = [];
  const load = async (agentId: string, cursor: string | undefined) => {
    calls.push(`${agentId}:${cursor ?? "start"}`);
    return activity({ nextCursor: agentId === "a" ? "a2" : null });
  };
  const first = await loadRoutinePage(["a", "b"], undefined, load);
  const cursor = nextRoutineCursor(first);
  expect(cursor).toEqual([{ agentId: "a", cursor: "a2" }]);
  await loadRoutinePage(["a", "b"], cursor, load);
  expect(calls).toEqual(["a:start", "b:start", "a:a2"]);
});

test("routine paging ends when no agent has more runs", () => {
  expect(nextRoutineCursor([{ agentId: "a", activity: activity() }])).toBeUndefined();
});

describe("routine overview", () => {
  const routineTurn = (id: string, fields: Parameters<typeof turn>[0] = {}) =>
    turn({ id, sessionId: session.id, sessionKind: "routine", ...fields });
  const pages = [
    [
      {
        agentId: "agent",
        activity: activity({
          sessions: [session],
          currentTurns: [routineTurn("live")],
          turns: [routineTurn("past1", { status: "completed" })],
          subjects: { live: "Weekly digest", past1: "Weekly digest" },
        }),
      },
    ],
    [
      {
        agentId: "agent",
        activity: activity({
          sessions: [session],
          turns: [routineTurn("past2", { status: "completed" })],
          subjects: { past2: "Inbox sweep" },
        }),
      },
    ],
  ];

  test("current work always comes from the first page and past runs from the shown one", () => {
    const ids = (pageIndex: number) =>
      routineOverviewEntries(pages, pageIndex, []).entries.map(({ entry }) => entry.id);
    expect(ids(0)).toEqual(["live", "past1"]);
    expect(ids(1)).toEqual(["live", "past2"]);
    expect(routineOverviewEntries(pages, 9, []).pageIndex).toBe(1);
  });

  test("search matches a run's subject or its agent's name, within the chosen agent", () => {
    const { entries } = routineOverviewEntries(pages, 0, []);
    const agents = [{ id: "agent", name: "Researcher" }];
    const ids = (agentId: string, search: string) =>
      visibleRoutineEntries(entries, agents, agentId, search).map(({ entry }) => entry.id);
    expect(ids("all", " DIGEST ")).toEqual(["live", "past1"]);
    expect(ids("all", "research")).toEqual(["live", "past1"]);
    expect(ids("all", "sweep")).toEqual([]);
    expect(ids("other", "")).toEqual([]);
  });
});
