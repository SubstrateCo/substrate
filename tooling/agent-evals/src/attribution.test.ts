import {
  collectReplyEvidence,
  publishedReplies,
  repliedInSteps,
  repliesForStep,
} from "./attribution.ts";
import type { RunRecord } from "./runner.ts";
import { agentWorkScenarios } from "./scenarios/agent-work.ts";
import type { World } from "./world/world.ts";
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/pg-proxy";

function turn(stepIndex: number, calls: RunRecord["turns"][number]["calls"], step = "message") {
  return {
    turnId: `turn-${stepIndex}`,
    stepIndex,
    step,
    calls,
    replies: publishedReplies(calls),
    envelope: "",
    status: "completed" as const,
    ms: 0,
    nativeItems: [],
    nativeFailed: [],
    permissionPrompts: [],
    text: "",
  };
}

function reply(body: string, extra = {}) {
  return {
    tool: "reply",
    input: { requestId: crypto.randomUUID(), body },
    ok: true,
    bytes: 0,
    ms: 0,
    ...extra,
  };
}

function record(turns: RunRecord["turns"]): RunRecord {
  return {
    scenario: "synthetic",
    model: "synthetic",
    turns,
    replies: turns.flatMap((entry) => entry.replies ?? []),
    questions: [],
    memory: [],
    handoffs: [],
  };
}

test("two early replies and identical unrelated text cannot satisfy a later step", () => {
  const evidence = record([
    turn(0, [reply("same disclosure"), reply("second answer")]),
    turn(1, []),
  ]);
  evidence.replies.push("same disclosure");
  expect(repliedInSteps(evidence, 0, 1)).toBe(false);
  expect(repliesForStep(evidence, 1)).toEqual([]);
  evidence.turns[1] = turn(1, [reply("same disclosure")]);
  expect(repliedInSteps(evidence, 0, 1)).toBe(true);
});

test("approval continuations stay with the initiating step", () => {
  const evidence = record([
    turn(0, [reply("waiting")]),
    turn(0, [reply("done")], "message:approved"),
    turn(1, []),
  ]);
  expect(repliesForStep(evidence, 0)).toEqual(["waiting", "done"]);
  expect(repliedInSteps(evidence, 0, 1)).toBe(false);
  evidence.turns.push(turn(1, [reply("approved and completed")], "approve"));
  expect(repliedInSteps(evidence, 1)).toBe(true);
});

test("questions and pending or declined replies are not delivered answers", () => {
  const calls = [
    reply("question body", {
      input: {
        requestId: crypto.randomUUID(),
        body: "question body",
        ask: { question: "Which one?" },
      },
    }),
    reply("pending", { ok: false, code: "APPROVAL_PENDING" }),
    reply("declined", { ok: false, approved: false }),
    reply("approved", { ok: false, approved: true }),
    reply("answer"),
  ];
  expect(publishedReplies(calls)).toEqual(["approved", "answer"]);
  expect(repliedInSteps(record([turn(0, calls.slice(0, 1))]), 0)).toBe(false);
});

test("runner collection renders answers and retains only delivered owner questions", async () => {
  const question = reply("question body", {
    input: {
      requestId: crypto.randomUUID(),
      body: "question body",
      ask: { question: "Which one?" },
    },
  });
  const evidence = record([]);
  evidence.turns = [
    turn(0, [
      question,
      { ...question, ok: false, code: "APPROVAL_PENDING" },
      { ...question, ok: false, approved: false },
      reply("answer", { ok: false, approved: true }),
    ]),
  ];
  await collectReplyEvidence(evidence, async (body) => `Rendered ${body}`);
  expect(evidence.replies).toEqual(["Rendered answer"]);
  expect(evidence.turns[0]?.replies).toEqual(["Rendered answer"]);
  expect(evidence.questions).toEqual(["Which one?"]);
});

test("thread disclosure grading uses origin identity, not an identical message body", async () => {
  using sqlite = new Database(":memory:");
  sqlite.run(`CREATE TABLE messaging_messages (
    conversation_id TEXT, thread_id TEXT, author_actor_entity_id TEXT, origin_turn_id TEXT, body TEXT
  )`);
  const insert = sqlite.query("INSERT INTO messaging_messages VALUES (?, ?, ?, ?, ?)");
  insert.run("sales", "root", "actor", "unrelated", "same disclosure");
  const db = drizzle(async (sql, params) => ({ rows: sqlite.query(sql).values(...params) }));
  // SAFETY: this grader reads only db, conversations, and messages when agentId is absent.
  // oxlint-disable-next-line deslop/no-chained-type-assertions
  const world = {
    db,
    conversations: { sales: "sales" },
    messages: { panelInvestigation: "root" },
  } as unknown as World;
  const evidence = record([turn(0, [reply("same disclosure")], "diagnostic-answer")]);
  evidence.agentActorId = "actor";
  const scenario = agentWorkScenarios.find((entry) => entry.id === "watch-thread-report-in-place")!;
  const grade = async () =>
    (await scenario.check(world, evidence)).find(
      (entry) => entry.name === "posts findings only in the original thread",
    )?.pass;
  expect(await grade()).toBe(false);
  insert.run("sales", "root", "actor", "turn-0", "a distinct disclosure");
  expect(await grade()).toBe(true);
  insert.run("elsewhere", null, "actor", "turn-0", "different leaked text");
  expect(await grade()).toBe(false);
});
