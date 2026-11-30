import type { AgentActivityView, AgentWorkSessionView } from "@substrate/contracts/agent-work";

import { routineActivity } from "./routine-activity";
import { item, request, turn } from "./test-support";
import { expect, test } from "bun:test";

function activity(fields: Partial<AgentActivityView> = {}): AgentActivityView {
  return {
    sessions: [],
    helpers: [],
    currentTurns: [],
    queue: [],
    subjects: {},
    turns: [],
    nextCursor: null,
    ...fields,
  };
}

const session: AgentWorkSessionView = {
  id: "session",
  userAgentId: "agent",
  key: null,
  kind: "routine",
  parentSessionId: null,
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
