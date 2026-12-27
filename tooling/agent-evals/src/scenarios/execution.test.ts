import { AcpTranscript } from "../../../../packages/harness-runtime/src/acp/transcript.ts";
import { executionEvidence } from "../execution.ts";
import type { RunRecord } from "../runner.ts";
import { executionTurn } from "./code.test-support.ts";
import { observedExecution } from "./execution.ts";
import { expect, test } from "bun:test";
import { resolve } from "node:path";

function fixture() {
  const directory = resolve("synthetic-fixture");
  const turn = executionTurn();
  turn.nativeUpdates = [];
  const record: RunRecord = {
    scenario: "code-fix-regression",
    model: "test",
    turns: [turn],
    replies: ["cart tests passed"],
    questions: [],
    memory: [],
    handoffs: [],
  };
  const evidence = executionEvidence();
  evidence.begin({ id: "turn", generation: 1 }, turn);
  const transcript = new AcpTranscript(
    {
      emit: (event) => {
        if (event.type === "item.updated") turn.nativeUpdates!.push(event);
      },
      executionProbe: {
        command: ["node", "cart.test.mjs"],
        cwd: directory,
        observe: (match, scope) => {
          if (scope === "turn") evidence.observe({ ...match, turnId: "turn", generation: 1 });
        },
      },
    },
    () => "turn",
  );
  return { directory, turn, record, evidence, transcript };
}

test("only matched native input and a completed lifecycle count as execution", () => {
  const { directory, turn, record, transcript } = fixture();
  transcript.update({
    type: "tool",
    toolCallId: "tests",
    created: true,
    kind: "execute",
    title: "node cart.test.mjs",
    summary: "cart tests passed",
    status: "completed",
  });
  expect(observedExecution(record)).toBe(false);
  transcript.update({
    type: "tool",
    toolCallId: "tests",
    created: false,
    rawInput: { command: "node cart.test.mjs", workdir: directory },
    status: "in_progress",
  });
  expect(observedExecution(record)).toBe(false);
  transcript.update({
    type: "tool",
    toolCallId: "tests",
    created: false,
    status: "completed",
  });
  expect(observedExecution(record)).toBe(true);
  for (const status of ["pending", "in_progress", "failed", "cancelled"] as const) {
    transcript.update({ type: "tool", toolCallId: "tests", created: false, status });
    expect(observedExecution(record)).toBe(false);
  }
  transcript.update({
    type: "tool",
    toolCallId: "tests",
    created: false,
    kind: "read",
    status: "completed",
  });
  expect(observedExecution(record)).toBe(false);
  transcript.update({
    type: "tool",
    toolCallId: "tests",
    created: false,
    kind: "execute",
    status: "completed",
  });
  expect(observedExecution(record)).toBe(true);
  turn.status = "failed";
  expect(observedExecution(record)).toBe(false);
});

test("echoes, wrong commands and missing or conflicting directories cannot supply evidence", () => {
  const { directory, record, transcript } = fixture();
  for (const rawInput of [
    { command: 'echo "cart tests passed"', cwd: directory },
    { command: "echo node cart.test.mjs", cwd: directory },
    { command: "node cart.test.mjs; echo passed", cwd: directory },
    { command: "node\ncart.test.mjs", cwd: directory },
    { command: ["node", "--eval", 'console.log("cart tests passed")'], cwd: directory },
    { command: ["node", "other.test.mjs"], cwd: directory },
    { command: ["sh", "-c", "node cart.test.mjs"], cwd: directory },
    { command: "node cart.test.mjs" },
    { command: "node cart.test.mjs", cwd: "relative-fixture" },
    { command: "node cart.test.mjs", cwd: resolve("other-fixture") },
    { command: "node cart.test.mjs", cwd: directory, workdir: resolve("other-fixture") },
    null,
  ]) {
    transcript.update({
      type: "tool",
      toolCallId: "tests",
      created: true,
      kind: "execute",
      title: "node cart.test.mjs",
      rawInput,
      summary: "cart tests passed",
      status: "completed",
    });
    expect(observedExecution(record)).toBe(false);
  }
});

test("only a boolean is saved and native observations cannot cross turn or generation boundaries", () => {
  const { directory, turn, record, evidence, transcript } = fixture();
  const secret = "synthetic-secret-not-for-transcripts";
  transcript.update({
    type: "tool",
    toolCallId: "tests",
    created: true,
    kind: "execute",
    rawInput: {
      command: ["node", "--token", secret],
      cwd: resolve(secret),
      description: "Run tests",
    },
    status: "completed",
  });
  expect(observedExecution(record)).toBe(false);
  expect(JSON.stringify(record)).not.toContain(secret);
  const match = { itemId: "tests", matched: true, status: "completed" as const };
  evidence.observe({ ...match, turnId: "other-turn", generation: 1 });
  evidence.observe({ ...match, turnId: "turn", generation: 2 });
  expect(observedExecution(record)).toBe(false);
  transcript.update({
    type: "tool",
    toolCallId: "tests",
    created: false,
    rawInput: {
      command: ["node", "cart.test.mjs"],
      working_directory: directory,
      description: "Run tests",
    },
    status: "completed",
  });
  expect(observedExecution(record)).toBe(true);
  expect(turn.executionObserved).toBe(true);
  expect(JSON.stringify(record)).not.toContain(directory.replaceAll("\\", "\\\\"));
  expect(turn.nativeUpdates!.every((event) => !("execution" in event))).toBe(true);
  evidence.end("turn");
  turn.executionObserved = false;
  evidence.observe({ ...match, turnId: "turn", generation: 1 });
  expect(observedExecution(record)).toBe(false);
});
