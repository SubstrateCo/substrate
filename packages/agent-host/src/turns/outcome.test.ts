import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import type { ServerToolName } from "@substrate/contracts/agent-tools/tools";

import { turnOutcome } from "./outcome.ts";
import { toolOutputs } from "./tool-results.ts";
import { expect, test } from "bun:test";

test("a turn without outputs is silent", () => {
  expect(turnOutcome([])).toBe("silent");
});

test("a question wins over the reply that carried it, and a proposal over a plain reply", () => {
  const reply = { kind: "message" as const, id: "m", conversationId: "c", threadId: null };
  expect(turnOutcome([reply, { kind: "request", id: "r", requestKind: "question" }])).toBe("asked");
  expect(turnOutcome([reply, { kind: "request", id: "r", requestKind: "proposal" }])).toBe(
    "proposed",
  );
  expect(turnOutcome([reply])).toBe("replied");
});

const ids = {
  turn: "00000000-0000-4000-8000-000000000001",
  message: "00000000-0000-4000-8000-000000000002",
  conversation: "00000000-0000-4000-8000-000000000003",
  thread: "00000000-0000-4000-8000-000000000004",
  question: "00000000-0000-4000-8000-000000000005",
  proposal: "00000000-0000-4000-8000-000000000006",
  task: "00000000-0000-4000-8000-000000000007",
  project: "00000000-0000-4000-8000-000000000008",
};
const createdAt = "2026-11-09T10:00:00.000Z";
const call = (tool: ServerToolName): WorkspaceApiRequest => ({
  tool,
  input: { requestId: ids.turn, body: "Which one?" },
  organizationId: "org-1",
  agentId: "00000000-0000-4000-8000-000000000009",
  turn: {
    turnId: ids.turn,
    attempt: 1,
  },
});

test("a server reply with ask records the message with its text in its place and the question", () => {
  const found = toolOutputs(call("reply"), {
    success: true,
    data: {
      messageId: ids.message,
      conversationId: ids.conversation,
      threadId: ids.thread,
      questionId: ids.question,
      createdAt,
    },
  });
  expect(found).toEqual([
    {
      kind: "message",
      id: ids.message,
      conversationId: ids.conversation,
      threadId: ids.thread,
      body: "Which one?",
    },
    { kind: "request", id: ids.question, requestKind: "question" },
  ]);
  expect(turnOutcome(found)).toBe("asked");
});

test("a server call that waits for approval records the proposal request", () => {
  const found = toolOutputs(call("delete_records"), {
    success: false,
    error: { code: "APPROVAL_PENDING", message: "Waiting for approval.", requestId: ids.proposal },
  });
  expect(found).toEqual([{ kind: "request", id: ids.proposal, requestKind: "proposal" }]);
  expect(turnOutcome(found)).toBe("proposed");
});

test("every created task is a record output and updated tasks are none", () => {
  const task = {
    id: ids.task,
    title: "Ship it",
    description: "",
    labels: [],
    status: "not_started",
    priority: "none",
    assignee: null,
    dueDate: null,
    project: { id: ids.project, name: "Launch" },
    parent: null,
    subtaskCount: 0,
    source: null,
    discussionConversationId: null,
    links: [],
    linked: { messages: [], messageCount: 0, records: [], recordCount: 0 },
    createdAt,
    updatedAt: createdAt,
  };
  const otherId = "00000000-0000-4000-8000-000000000010";
  const data = {
    records: [
      { recordId: ids.task, detail: task },
      { recordId: otherId, detail: { ...task, id: otherId, title: "Follow up" } },
    ],
  };
  expect(toolOutputs(call("create_tasks"), { success: true, data })).toEqual([
    { kind: "record", entityType: "task", id: ids.task },
    { kind: "record", entityType: "task", id: otherId },
  ]);
  // The owner's turn view lists records the turn created, not the ones it changed.
  expect(toolOutputs(call("update_tasks"), { success: true, data })).toEqual([]);
});

test("compact task/project creates keep record outputs without details", () => {
  const recordIds = [ids.task, ids.project];
  for (const [create, update, entityType] of [
    ["create_tasks", "update_tasks", "task"],
    ["create_projects", "update_projects", "project"],
  ] as const) {
    const data = { records: [], recordIds };
    expect(toolOutputs(call(create), { success: true, data })).toEqual(
      recordIds.map((id) => ({ kind: "record", entityType, id })),
    );
    expect(toolOutputs(call(update), { success: true, data })).toEqual([]);
  }
});

test("failed calls, read tools and unknown result shapes produce nothing", () => {
  expect(
    toolOutputs(call("reply"), { success: false, error: { code: "X", message: "x" } }),
  ).toEqual([]);
  expect(toolOutputs(call("search"), { success: true, data: { messageId: ids.message } })).toEqual(
    [],
  );
});
