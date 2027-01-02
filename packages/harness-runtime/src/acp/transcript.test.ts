import type { HarnessEventBody } from "@substrate/contracts/harness-runtime";

import type { ExecutionMatch } from "../adapters/execution-probe.ts";
import type { EventScope } from "../adapters/types.ts";
import { progressSummary } from "./progress.ts";
import { AcpTranscript } from "./transcript.ts";
import { updateV1 } from "./v1/events.ts";
import { SessionUpdatesV2 } from "./v2/events.ts";
import { expect, test } from "bun:test";

test("an external managed call's first event never claims replay safety, even with no arguments", () => {
  const events: HarnessEventBody[] = [];
  const transcript = new AcpTranscript(
    {
      emit: (body) => events.push(body),
      hostTools: { server: "host", title: () => "Remote read", replaySafe: () => false },
    },
    () => "session",
  );
  transcript.update({
    type: "tool",
    toolCallId: "external",
    created: true,
    name: "mcp__host__remote",
    status: "pending",
  });
  transcript.update({
    type: "tool",
    toolCallId: "external",
    created: false,
    rawInput: { requestId: "late-input" },
    status: "in_progress",
  });
  const started = events.filter((event) => event.type === "item.started");
  expect(started).toHaveLength(1);
  expect(started[0]).not.toHaveProperty("hostTool");
});

test("ACP compaction lifecycle and failure details survive both protocol normalizers", () => {
  for (const version of [1, 2]) {
    const v2 = new SessionUpdatesV2();
    const events: HarnessEventBody[] = [];
    const transcript = new AcpTranscript({ emit: (body) => events.push(body) }, () => "session");
    for (const status of ["in_progress", "failed", "cancelled", "completed"]) {
      const raw = {
        sessionUpdate: "compaction_update" as const,
        compactionId: "compact-1",
        status,
        error: status === "failed" ? "Provider unavailable." : null,
      };
      const update = version === 1 ? updateV1(raw) : v2.reduce(raw);
      if (update && update.type === "compaction") transcript.update(update);
    }
    expect(events).toEqual(
      ["in_progress", "failed", "cancelled", "completed"].map((status) => ({
        type: "compaction",
        compactionId: "compact-1",
        status,
        error: status === "failed" ? "Provider unavailable." : null,
      })),
    );
  }
});

test("the transcript flushes text before tools and emits each tool terminal event once", () => {
  const events: { body: HarnessEventBody; scope?: EventScope }[] = [];
  const transcript = new AcpTranscript(
    { emit: (body, scope) => events.push({ body, scope }) },
    () => "session",
  );
  transcript.update({ type: "text", text: "Hello ", messageId: "m1" });
  transcript.update({ type: "text", text: "world", messageId: "m1" });
  transcript.update({
    type: "tool",
    toolCallId: "t1",
    created: true,
    title: "Read",
    status: "pending",
  });
  transcript.update({ type: "tool", toolCallId: "t1", created: false, status: "completed" });
  transcript.update({ type: "tool", toolCallId: "t1", created: false, status: "completed" });
  transcript.flush();
  expect(events[0]).toEqual({ body: { type: "text", text: "Hello world" }, scope: "session" });
  expect(events.filter((event) => event.body.type === "item.started")).toHaveLength(1);
  expect(events.filter((event) => event.body.type === "item.completed")).toEqual([
    { body: { type: "item.completed", itemId: "t1", status: "completed" }, scope: "session" },
  ]);
});

test("v2 message replacements retain their original turn ownership", () => {
  const events: { body: HarnessEventBody; scope?: EventScope }[] = [];
  const transcript = new AcpTranscript(
    { emit: (body, scope) => events.push({ body, scope }) },
    () => "turn",
  );
  const updates = new SessionUpdatesV2();
  const message = (text: string) => {
    const update = updates.reduce({
      sessionUpdate: "agent_message",
      messageId: "a",
      content: [{ type: "text", text }],
    });
    if (update?.type === "text") transcript.update(update);
  };
  transcript.beginTurn();
  message("First");
  transcript.flush();
  message("First answer");
  transcript.beginTurn();
  message("First answer, late");
  transcript.update({ type: "text", text: "Current", messageId: "b" });
  transcript.flush();
  expect(events).toEqual([
    { body: { type: "text", text: "First" }, scope: "turn" },
    { body: { type: "text", text: " answer" }, scope: "turn" },
    { body: { type: "text", text: ", late" }, scope: "session" },
    { body: { type: "text", text: "Current" }, scope: "turn" },
  ]);
});

test("v1 tool calls retain a short result summary and target", () => {
  const update = updateV1({
    sessionUpdate: "tool_call_update",
    toolCallId: "read",
    locations: [{ path: "/project/config.ts", line: 12 }],
    content: [
      {
        type: "content",
        content: { type: "text", text: "Found 3 matching settings.\n\nFull output." },
      },
    ],
  });
  expect(update).toMatchObject({
    type: "tool",
    summary: "Found 3 matching settings.",
    target: "/project/config.ts",
  });
});

test("v2 tool patches retain late input, explicit clears and distinct statuses", () => {
  const updates = new SessionUpdatesV2();
  updates.reduce({
    sessionUpdate: "tool_call_update",
    toolCallId: "t",
    title: "Read",
    status: "pending",
  });
  expect(
    updates.reduce({
      sessionUpdate: "tool_call_update",
      toolCallId: "t",
      rawInput: { path: "/project/config.ts" },
      title: null,
      status: "paused",
    }),
  ).toMatchObject({
    type: "tool",
    status: "paused",
    title: null,
    rawInput: { path: "/project/config.ts" },
  });
  expect(
    updates.reduce({
      sessionUpdate: "tool_call_update",
      toolCallId: "t",
      status: "cancelled",
      content: null,
    }),
  ).toMatchObject({ status: "cancelled", summary: null });
});

test("v2 plans retain high-level progress", () => {
  const updates = new SessionUpdatesV2();
  expect(
    updates.reduce({
      sessionUpdate: "plan_update",
      plan: {
        type: "items",
        planId: "p",
        entries: [
          { content: "Inspect configuration", status: "completed", priority: "high" },
          { content: "Apply the fix", status: "in_progress", priority: "high" },
        ],
      },
    }),
  ).toMatchObject({
    type: "plan",
    plan: {
      id: "p",
      steps: [
        { text: "Inspect configuration", status: "completed" },
        { text: "Apply the fix", status: "in_progress" },
      ],
    },
  });
  expect(
    updates.reduce({
      sessionUpdate: "plan_update",
      plan: {
        type: "markdown",
        planId: "p",
        content: "Review settings.\n\nFull implementation details.",
      },
    }),
  ).toMatchObject({
    type: "plan",
    plan: { id: "p", steps: [], summary: "Review settings." },
  });
  expect(
    updates.reduce({
      sessionUpdate: "plan_removed",
      planId: "p",
    }),
  ).toMatchObject({ type: "plan", plan: { id: "p", steps: [] } });
});

test("summaries stay compact and streamed text is joined before it is summarized", () => {
  expect(progressSummary("x".repeat(400))).toBe(`${"x".repeat(299)}…`);
  const updates = new SessionUpdatesV2();
  for (const text of ["Found ", "3 matches.\n\n", "Full output."]) {
    const update = updates.reduce({
      sessionUpdate: "tool_call_content_chunk",
      toolCallId: "t",
      content: { type: "content", content: { type: "text", text } },
    });
    if (text.startsWith("3")) expect(update).toMatchObject({ summary: "Found 3 matches." });
    if (text.startsWith("Full")) expect(update).toBeUndefined();
  }
  expect(
    updates.reduce({
      sessionUpdate: "tool_call_update",
      toolCallId: "t",
      content: [],
    }),
  ).toMatchObject({ summary: null });
  expect(
    updates.reduce({
      sessionUpdate: "tool_call_content_chunk",
      toolCallId: "t",
      content: { type: "content", content: { type: "text", text: "Replacement." } },
    }),
  ).toMatchObject({ summary: "Replacement." });
});

test("v1 null input is omitted, while a v2 null status resets to waiting", () => {
  expect(
    updateV1({
      sessionUpdate: "tool_call_update",
      toolCallId: "t",
      rawInput: null,
      content: null,
    }),
  ).toEqual({ type: "tool", toolCallId: "t", created: false });
  expect(
    new SessionUpdatesV2().reduce({
      sessionUpdate: "tool_call_update",
      toolCallId: "t",
      status: null,
    }),
  ).toMatchObject({ status: "pending" });
});

test("execution probing is opt-in and never adds native input to the product transcript", () => {
  for (const enabled of [false, true]) {
    const events: HarnessEventBody[] = [];
    const observations: ExecutionMatch[] = [];
    const secret = "synthetic-secret-not-for-events";
    const transcript = new AcpTranscript(
      {
        emit: (event) => events.push(event),
        executionProbe: enabled
          ? {
              command: ["node", "checks.mjs"],
              cwd: process.cwd(),
              observe: (match) => observations.push(match),
            }
          : undefined,
      },
      () => "turn",
    );
    transcript.update({
      type: "tool",
      toolCallId: "execute",
      created: true,
      kind: "execute",
      rawInput: {
        command: ["node", "--token", secret],
        cwd: `/private/${secret}`,
        description: "Run checks",
      },
      status: "completed",
    });
    expect(JSON.stringify(events)).not.toContain(secret);
    expect(events.every((event) => !("execution" in event))).toBe(true);
    if (enabled) {
      expect(observations).toEqual([{ itemId: "execute", matched: false, status: "completed" }]);
    } else expect(observations).toEqual([]);
  }
});
