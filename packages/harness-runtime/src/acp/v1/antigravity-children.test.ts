import { ChildProgress } from "../events.ts";
import { AntigravityChildWork } from "./antigravity-children.ts";
import { antigravityForwardedChildV1 } from "./events.ts";
import type { SessionUpdate } from "@agentclientprotocol/sdk/unstable";
import { expect, test } from "bun:test";

const root = "11111111-2222-4333-8444-555555555555";
const child = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

test("holds for running commands until their individual terminal patches", () => {
  const work = new AntigravityChildWork(root);
  for (const toolCallId of ["one", "two"]) {
    expect(
      work.onUpdate({
        sessionUpdate: "tool_call",
        toolCallId,
        kind: "execute",
        title: "Run command",
        status: "in_progress",
      }),
    ).toBe("command");
  }
  work.onUpdate({ sessionUpdate: "tool_call_update", toolCallId: "one", status: "completed" });
  work.onUpdate({ sessionUpdate: "tool_call_update", toolCallId: "two", title: "Still running" });
  expect(work.active).toBe(true);
  work.onUpdate({ sessionUpdate: "tool_call_update", toolCallId: "two", status: "failed" });
  work.onUpdate({ sessionUpdate: "tool_call_update", toolCallId: "two", status: "in_progress" });
  expect(work.active).toBe(false);
});

test("patches without an announcement in this turn cannot hold it", () => {
  const work = new AntigravityChildWork(root);
  work.onUpdate({
    sessionUpdate: "tool_call_update",
    toolCallId: "old-command",
    kind: "execute",
    status: "in_progress",
  });
  work.onUpdate({
    sessionUpdate: "tool_call_update",
    toolCallId: `${child}:old-tool`,
    status: "in_progress",
  });
  work.onUpdate({
    sessionUpdate: "tool_call_update",
    toolCallId: "old-launch",
    title: "Run invoke_subagent",
    status: "completed",
  });
  expect(work.expectsFollowUp).toBe(false);
});

test("a daemon flag survives sparse patches and releases an already observed command", () => {
  const work = new AntigravityChildWork(root);
  work.onUpdate({
    sessionUpdate: "tool_call",
    toolCallId: "daemon",
    kind: "execute",
    title: "Run server",
    status: "in_progress",
  });
  expect(work.active).toBe(true);
  work.onUpdate({
    sessionUpdate: "tool_call_update",
    toolCallId: "daemon",
    rawInput: { IsDaemon: true },
  });
  work.onUpdate({
    sessionUpdate: "tool_call_update",
    toolCallId: "daemon",
    status: "in_progress",
  });
  expect(work.expectsFollowUp).toBe(false);
});

test("a completed launch allows a follow-up without asserting the child's state", () => {
  const work = new AntigravityChildWork(root);
  work.onUpdate({
    sessionUpdate: "tool_call",
    toolCallId: "launch",
    title: "Run swarm",
    _meta: { antigravity: { swarm: { tool: "swarm", action: "add" } } },
    status: "in_progress",
  });
  expect(work.expectsFollowUp).toBe(false);
  work.onUpdate({ sessionUpdate: "tool_call_update", toolCallId: "launch", status: "completed" });
  expect(work.expectsFollowUp).toBe(true);
  expect(work.active).toBe(false);
});

test("a failed launch and a completed MCP lookalike do not hold the turn", () => {
  const work = new AntigravityChildWork(root);
  work.onUpdate({
    sessionUpdate: "tool_call",
    toolCallId: "failed",
    title: "Run invoke_subagent",
    status: "failed",
  });
  work.onUpdate({
    sessionUpdate: "tool_call",
    toolCallId: "mcp",
    title: "Run invoke_subagent",
    status: "completed",
    _meta: { is_mcp_tool_call: true },
  });
  expect(work.expectsFollowUp).toBe(false);
});

test("forwarded tool progress stays attributed and excludes child input, output, and paths", () => {
  const work = new AntigravityChildWork(root);
  const call: SessionUpdate = {
    sessionUpdate: "tool_call",
    toolCallId: `${child}:call`,
    title: "Read private child file",
    kind: "read",
    status: "in_progress",
    rawInput: { path: "/private/file" },
    locations: [{ path: "/private/file" }],
    content: [{ type: "content", content: { type: "text", text: "private result" } }],
  };
  const forwarded = antigravityForwardedChildV1(root, call)!;
  expect(new ChildProgress().update(forwarded.sessionId, forwarded.progress)).toEqual({
    created: true,
    kind: "other",
    status: "in_progress",
    title: `Subagent · ${child} · Read`,
    toolCallId: `acp:child:${JSON.stringify([child, "tool", "call"])}`,
    type: "tool",
  });
  expect(work.onUpdate(call)).toBe("forwarded");
  expect(work.active).toBe(true);
  work.onUpdate({
    sessionUpdate: "tool_call_update",
    toolCallId: call.toolCallId,
    status: "completed",
  });
  expect(work.active).toBe(false);
  expect(antigravityForwardedChildV1(root, { ...call, toolCallId: `${root}:12` })).toBeUndefined();
});
