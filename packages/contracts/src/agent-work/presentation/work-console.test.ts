import type { AgentActivityView, AgentWorkSessionView } from "../index";
import { hiddenConversation } from "./hidden-records";
import { item, request, turn } from "./test-support";
import {
  agentActivityEntries,
  queueEntry,
  selectedWorkEntry,
  turnEntry,
  workEntryDetails,
  workEntryStatus,
  workSubject,
} from "./work-console";
import { describe, expect, test } from "bun:test";

test("memory work has a short subject rather than its private reflection instructions", () => {
  const session = {
    id: "memory",
    userAgentId: "agent",
    key: "memory:agent",
    kind: "memory" as const,
    origin: null,
    destination: null,
    status: "idle" as const,
    resetGeneration: 0,
    resetReason: null,
    placeVisible: true,
    createdAt: "2026-11-08T10:00:00Z",
    updatedAt: "2026-11-08T10:00:00Z",
  };
  expect(workSubject("Review private transcript data", session)).toBe("Memory review");
  expect(workSubject("", session)).toBe("Memory review");
});

test("subjects remove routing tokens instead of exposing actor IDs in work titles", () => {
  expect(
    workSubject("@[agent:00000000-0000-0000-0000-000000000001] Review\n  the launch plan"),
  ).toBe("Review the launch plan");
  expect(workSubject("")).toBe("Agent work");
  expect(
    turnEntry(turn({ placeVisible: false }), "Secret launch plan", undefined, []).subject,
  ).toBe("A conversation you can’t open");
});

test("a finished turn with an unanswered request stays in Needs you rather than Running", () => {
  const finished = turn({ status: "completed", outcome: "asked" });
  expect(turnEntry(finished, "Launch audience", undefined, [request()]).group).toBe("Needs you");
  expect(
    turnEntry(finished, "Launch audience", undefined, [request({ status: "resolved" })], true)
      .group,
  ).toBe("History");
});

test("uncertain delivery needs a decision; normal waiting does not", () => {
  const queue = {
    sessionId: "session",
    subject: "Review the plan",
    items: [item()],
    waitReason: "pickup" as const,
    blockingTurnId: null,
  };
  expect(queueEntry(queue).group).toBe("Waiting");
  expect(queueEntry({ ...queue, waitReason: "uncertain" }).group).toBe("Needs you");
});

const dmSession: AgentWorkSessionView = {
  id: "session",
  userAgentId: "agent",
  key: null,
  kind: "dm",
  origin: { conversationId: "launch", threadId: null },
  destination: null,
  status: "idle",
  resetGeneration: 0,
  resetReason: null,
  placeVisible: true,
  createdAt: "2026-11-08T10:00:00Z",
  updatedAt: "2026-11-08T10:00:00Z",
};

function activityPage(fields: Partial<AgentActivityView> = {}): AgentActivityView {
  return {
    sessions: [dmSession],
    currentTurns: [],
    queue: [],
    subjects: {},
    turns: [],
    nextCursor: null,
    refreshInMs: null,
    ...fields,
  };
}

const queued = {
  sessionId: "session",
  subject: "Review the plan",
  items: [item({ id: "q1" }), item({ id: "q2" })],
  waitReason: "pickup" as const,
  blockingTurnId: null,
};

describe("agent activity", () => {
  const pages = [
    activityPage({
      currentTurns: [turn({ id: "live" })],
      queue: [queued],
      turns: [turn({ id: "old1", status: "completed", itemIds: ["i1"] })],
    }),
    activityPage({ turns: [turn({ id: "old2", status: "completed" })] }),
  ];

  test("lists current and waiting work from the first page, and history from the shown page", () => {
    const ids = (pageIndex: number) =>
      agentActivityEntries(pages, pageIndex, []).entries.map((entry) => entry.id);
    expect(ids(0)).toEqual(["live", "q1", "old1"]);
    expect(ids(1)).toEqual(["live", "q1", "old2"]);
    expect(ids(5)).toEqual(["live", "q1", "old2"]);
  });

  test("a selection opens work from any loaded page, by turn or by one of its items", () => {
    const work = agentActivityEntries(pages, 0, []);
    expect(selectedWorkEntry(work, { turnId: "old2" }, undefined, "agent", [])?.id).toBe("old2");
    expect(selectedWorkEntry(work, { itemId: "i1" }, undefined, "agent", [])?.id).toBe("old1");
    expect(selectedWorkEntry(work, { itemId: "q2" }, undefined, "agent", [])?.id).toBe("q1");
  });

  test("a turn on no loaded page opens from its own read, only for this agent", () => {
    const work = agentActivityEntries(pages, 0, []);
    const alone = turn({ id: "alone" });
    expect(selectedWorkEntry(work, { turnId: "alone" }, alone, "agent", [])?.id).toBe("alone");
    expect(selectedWorkEntry(work, { turnId: "alone" }, alone, "other", [])).toBeUndefined();
  });
});

describe("workEntryDetails", () => {
  const sessions = new Map([[dmSession.id, dmSession]]);
  const conversations = [{ id: "launch", name: "launch", kind: "channel" as const }];

  test("names the conversation the work came from and counts queued inputs", () => {
    const details = workEntryDetails(queueEntry(queued), sessions, conversations, []);
    expect(details.context).toBe("launch · 2 inputs");
    expect(details.summary).toBe("Waiting for the desktop to pick this up");
  });

  test("hides a conversation the owner can't open", () => {
    const hidden = new Map([[dmSession.id, { ...dmSession, placeVisible: false }]]);
    expect(
      workEntryDetails(turnEntry(turn(), "x", undefined, []), hidden, conversations, []).context,
    ).toBe(hiddenConversation);
  });

  test("an open request on the turn replaces the summary with what it asks", () => {
    const question = (id: string, text: string) => ({
      id,
      header: id,
      question: text,
      options: [],
      multiSelect: false,
      allowCustom: true,
    });
    const asking = request({
      payload: {
        type: "questions",
        title: "Audience",
        questions: [question("a", "Who reads it?"), question("b", "When?")],
      },
    });
    const details = workEntryDetails(
      turnEntry(turn({ activity: "Drafting" }), "x", undefined, []),
      sessions,
      conversations,
      [asking],
    );
    expect(details.request).toBe(asking);
    expect(details.summary).toBe("Who reads it? · When?");
  });
});

test("past work that finished with output reads Completed; silent work keeps its own label", () => {
  const now = Date.parse("2026-11-08T11:00:00Z");
  const done = (outcome: "replied" | "silent") =>
    workEntryStatus(
      turnEntry(turn({ status: "completed", outcome }), "x", undefined, [], true),
      now,
      undefined,
    ).label;
  expect(done("replied")).toBe("Completed");
  expect(done("silent")).not.toBe("Completed");
  expect(
    workEntryStatus(queueEntry({ ...queued, waitReason: "uncertain" }), now, undefined),
  ).toEqual({ tone: "attention", label: "Delivery uncertain" });
});
