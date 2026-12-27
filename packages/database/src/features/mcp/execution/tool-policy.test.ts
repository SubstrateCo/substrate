import { mcpTools, type ServerToolName } from "@substrate/contracts/agent-tools/tools";

import { decideToolCall } from "./tool-policy";
import { expect, test } from "bun:test";

// SAFETY: mcpTools is the registry whose keys define ServerToolName.
const allTools = Object.keys(mcpTools) as ServerToolName[];

const interactive = {
  handoff: false,
  kind: "interactive",
  sessionKind: "dm",
  addressed: true,
  privateDestination: true,
  proactiveEnabled: true,
  userAgentId: "self-agent",
} as const;
const unattended = {
  ...interactive,
  kind: "unattended",
  addressed: false,
  privateDestination: false,
} as const;

test("agent creation requires approval; update_agent allows interactive self-edits and proposes unattended or cross-agent edits", () => {
  for (const turn of [interactive, unattended]) {
    expect(decideToolCall(turn, "create_agent").type).toBe("propose");
    for (const tool of ["move_messages", "remove_message_attachments"] as const)
      expect(decideToolCall(turn, tool).type).toBe("execute");
  }
  expect(decideToolCall(interactive, "update_agent", undefined, false, "self-agent").type).toBe(
    "execute",
  );
  expect(decideToolCall(interactive, "update_agent", undefined, false, "other-agent").type).toBe(
    "propose",
  );
  expect(decideToolCall(unattended, "update_agent", undefined, false, "self-agent").type).toBe(
    "propose",
  );
  expect(decideToolCall(unattended, "update_agent", undefined, false, "other-agent").type).toBe(
    "propose",
  );
});

test("saved work can investigate and file tickets without bypassing mandatory approvals", () => {
  for (const sessionKind of ["subscription", "routine", "task"] as const) {
    const turn = { ...unattended, sessionKind, proactiveEnabled: false };
    for (const tool of [
      "read_thread",
      "search",
      "list_tasks",
      "create_tasks",
      "update_tasks",
      "wake_me",
    ] as const)
      expect(decideToolCall(turn, tool).type).toBe("execute");
    expect(decideToolCall(turn, "delete_records").type).toBe("propose");
  }
});

test("automatic watch retirement uses ordinary watch authority in every place", () => {
  const decide = (turn: Parameters<typeof decideToolCall>[0]) =>
    decideToolCall(turn, "create_subscriptions").type;
  expect(decide(interactive)).toBe("execute");
  expect(decide({ ...interactive, addressed: false })).toBe("execute");
  expect(decide({ ...interactive, privateDestination: false })).toBe("execute");
  expect(decide({ ...unattended, review: "setup" })).toBe("execute");
});

test("a handoff refuses writes but permits reads", () => {
  const turn = { ...interactive, handoff: true };
  for (const tool of ["reply", "create_tasks", "delete_records"] as const)
    expect(decideToolCall(turn, tool)).toMatchObject({
      type: "refuse",
      message: expect.stringContaining("save_handoff"),
    });
  expect(decideToolCall(turn, "get_records")).toEqual({ type: "execute" });
});

test("handoff write refusal precedes review exceptions", () => {
  for (const review of ["setup", "weekly"] as const) {
    const turn = { ...interactive, handoff: true, review };
    for (const tool of allTools) {
      if (mcpTools[tool].readOnly) continue;
      expect(decideToolCall(turn, tool)).toMatchObject({
        type: "refuse",
        message: expect.stringContaining("save_handoff"),
      });
    }
    expect(decideToolCall(turn, "list_subscriptions")).toEqual({ type: "execute" });
  }
});

test("memory reviews refuse server tools, including reads", () => {
  for (const review of [undefined, "setup", "weekly"] as const) {
    for (const turn of [unattended, { ...interactive, handoff: true }]) {
      for (const tool of allTools)
        expect(decideToolCall({ ...turn, sessionKind: "memory", review }, tool)).toMatchObject({
          type: "refuse",
          message: expect.stringContaining("update_memory"),
        });
    }
  }
});

test("only self-initiated watches and timers need proactive assistance", () => {
  for (const tool of ["create_subscriptions", "wake_me"] as const) {
    expect(decideToolCall({ ...unattended, proactiveEnabled: false }, tool).type).toBe("refuse");
    expect(decideToolCall(unattended, tool).type).toBe("execute");
    expect(decideToolCall({ ...interactive, proactiveEnabled: false }, tool).type).toBe("execute");
  }
  for (const tool of [
    "attach_files",
    "share_records",
    "upload_file",
    "create_channels",
    "create_routine",
    "update_routine",
    "delete_routine",
  ] as const)
    expect(decideToolCall(unattended, tool).type).toBe("execute");
});

test("a channel request can investigate and act with proactive assistance off", () => {
  const channel = {
    ...interactive,
    sessionKind: "thread",
    privateDestination: false,
    proactiveEnabled: false,
  } as const;
  for (const tool of ["search", "list_tasks", "create_tasks", "reply"] as const)
    expect(decideToolCall(channel, tool).type).toBe("execute");
  expect(decideToolCall(channel, "delete_records").type).toBe("propose");
});

test("saved and background work can publish to any accessible requested destination", () => {
  for (const sessionKind of ["routine", "subscription", "dm", "task"] as const) {
    const turn = { ...unattended, sessionKind };
    expect(decideToolCall(turn, "reply").type).toBe("execute");
    expect(decideToolCall(turn, "reply", { topLevel: true }).type).toBe("execute");
    expect(
      decideToolCall(turn, "reply", {
        to: { conversationId: "engineering", threadId: "requested-thread" },
      }).type,
    ).toBe("execute");
    expect(decideToolCall(turn, "reply", { to: { recordId: "requested-record" } }).type).toBe(
      "execute",
    );
  }
});

test("weekly upkeep permits subscription edits and only the private digest", () => {
  const review = {
    ...unattended,
    review: "weekly",
    privateDestination: true,
  } as const;
  for (const tool of [
    "list_subscriptions",
    "create_subscriptions",
    "update_subscriptions",
    "delete_subscriptions",
    "upload_file",
  ] as const)
    expect(decideToolCall(review, tool).type).toBe("execute");
  for (const tool of ["list_notifications", "wake_me", "create_tasks", "delete_records"] as const)
    expect(decideToolCall(review, tool).type).toBe("refuse");
  expect(decideToolCall({ ...review, proactiveEnabled: false }, "create_subscriptions").type).toBe(
    "refuse",
  );
  expect(decideToolCall(review, "reply").type).toBe("execute");
  expect(decideToolCall(review, "reply", { topLevel: true }).type).toBe("execute");
  expect(decideToolCall({ ...review, privateDestination: false }, "reply").type).toBe("refuse");
  expect(decideToolCall({ ...review, review: "setup" }, "list_notifications").type).toBe("execute");
});
