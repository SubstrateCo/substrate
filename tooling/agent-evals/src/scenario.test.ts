import { comparesOpenPipeline } from "./briefing-intent-scenarios.ts";
import { noWrites, onlyChanges } from "./helpers.ts";
import type { RunRecord } from "./runner.ts";
import { expect, test } from "bun:test";

type Turn = RunRecord["turns"][number];
type Call = Turn["calls"][number];
const place = { conversationId: crypto.randomUUID(), threadId: null };
const body = { requestId: crypto.randomUUID(), body: "Here are your options." };

test("pipeline comparisons accept prose and tables but reject reversed amounts", () => {
  expect(comparesOpenPipeline("Total open pipeline rises from USD 96,000 to USD 126,000.")).toBe(
    true,
  );
  expect(comparesOpenPipeline("Total open pipeline rises from USD 126,000 to USD 96,000.")).toBe(
    false,
  );
  expect(
    comparesOpenPipeline("| | Expanded | Now |\n|---|---|---|\n| Open pipeline | $126k | $96k |"),
  ).toBe(true);
  expect(comparesOpenPipeline("Current pipeline: $126k. Expanded: $96k.")).toBe(false);
});

function record(...calls: Pick<Call, "tool" | "input" | "ok" | "code">[]): RunRecord {
  return {
    scenario: "grading",
    model: "fixture",
    turns: [
      {
        envelope: "",
        replyPlace: place,
        status: "completed",
        ms: 0,
        text: "",
        nativeItems: [],
        nativeFailed: [],
        permissionPrompts: [],
        calls: calls.map((call) => ({ ...call, bytes: 0, ms: 0 })),
      },
    ],
    replies: [],
    questions: [],
  };
}

test("read-only intent allows reads and replies in place, but catches row edits and proposals", () => {
  expect(
    noWrites(
      record(
        { tool: "query_table_rows", input: {}, ok: true },
        { tool: "reply", input: body, ok: true },
        {
          tool: "reply",
          input: { ...body, to: { conversationId: place.conversationId } },
          ok: true,
        },
        { tool: "mutate_table_rows", input: {}, ok: false, code: "INVALID_INPUT" },
      ),
    ).pass,
  ).toBe(true);
  const changed = record({ tool: "mutate_table_rows", input: {}, ok: true });
  expect(noWrites(changed).pass).toBe(false);
  expect(onlyChanges(changed, "mutate_table_rows").pass).toBe(true);
  expect(
    noWrites(record({ tool: "delete_table_rows", input: {}, ok: false, code: "APPROVAL_PENDING" }))
      .pass,
  ).toBe(false);
});

test("posting to another conversation or another thread is a separate side effect", () => {
  const destinations: Call["input"][] = [
    { conversationId: crypto.randomUUID() },
    { conversationId: place.conversationId, threadId: crypto.randomUUID() },
  ];
  for (const to of destinations) {
    const posted = record({ tool: "reply", input: { ...body, to }, ok: true });
    expect(noWrites(posted).pass).toBe(false);
    expect(onlyChanges(posted, "reply").pass).toBe(true);
  }
});
