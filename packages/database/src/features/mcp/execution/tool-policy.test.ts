import { needsLiveTurn } from "../handlers";
import { decideToolCall } from "./tool-policy";
import { expect, test } from "bun:test";

const interactive = {
  handoff: false,
  kind: "interactive",
  sessionKind: "dm",
  addressed: true,
  privateDestination: true,
  proactiveEnabled: true,
} as const;
const unattended = {
  ...interactive,
  kind: "unattended",
  addressed: false,
  privateDestination: false,
} as const;

test("only interactive turns can propose agent changes", () => {
  for (const tool of ["create_agent", "update_agent"] as const) {
    expect(decideToolCall(interactive, tool).type).toBe("propose");
    expect(decideToolCall(unattended, tool).type).toBe("refuse");
  }
});

test("saved work can investigate and file tickets without bypassing mandatory approvals", () => {
  for (const sessionKind of ["subscription", "routine", "task"] as const) {
    const turn = { ...unattended, sessionKind, proactiveEnabled: false };
    for (const tool of [
      "read_thread",
      "search",
      "list_tasks",
      "create_task",
      "update_task",
      "wake_me",
    ] as const)
      expect(decideToolCall(turn, tool).type).toBe("execute");
    expect(decideToolCall(turn, "delete_records").type).toBe("propose");
  }
});

test("automatic watch retirement needs review in a private owner request", () => {
  const decide = (turn: Parameters<typeof decideToolCall>[0]) =>
    decideToolCall(turn, "subscribe", undefined, false, true).type;
  expect(decide(interactive)).toBe("propose");
  expect(decide({ ...interactive, addressed: false })).toBe("refuse");
  expect(decide({ ...interactive, privateDestination: false })).toBe("refuse");
  expect(decide({ ...unattended, review: "setup" })).toBe("refuse");
});

test("a handoff refuses writes but permits reads", () => {
  const turn = { ...interactive, handoff: true };
  for (const tool of ["reply", "create_task", "delete_records"] as const)
    expect(decideToolCall(turn, tool)).toMatchObject({
      type: "refuse",
      message: expect.stringContaining("save_handoff"),
    });
  expect(decideToolCall(turn, "get_record")).toEqual({ type: "execute" });
});

test("memory reviews refuse server tools, including reads", () => {
  for (const tool of ["get_record", "create_task", "reply"] as const)
    expect(decideToolCall({ ...unattended, sessionKind: "memory" }, tool)).toMatchObject({
      type: "refuse",
      message: expect.stringContaining("update_memory"),
    });
});

test("only self-initiated watches and timers need proactive assistance", () => {
  for (const tool of ["subscribe", "wake_me"] as const) {
    expect(decideToolCall({ ...unattended, proactiveEnabled: false }, tool).type).toBe("refuse");
    expect(decideToolCall(unattended, tool).type).toBe("execute");
    expect(decideToolCall({ ...interactive, proactiveEnabled: false }, tool).type).toBe("execute");
  }
  for (const tool of ["attach_file", "share_record"] as const)
    expect(decideToolCall(unattended, tool)).toEqual({ type: "refuse", message: needsLiveTurn });
  expect(decideToolCall(unattended, "create_routine").type).toBe("refuse");
});

test("a channel request can investigate and act with proactive assistance off", () => {
  const channel = {
    ...interactive,
    sessionKind: "thread",
    privateDestination: false,
    proactiveEnabled: false,
  } as const;
  for (const tool of ["search", "list_tasks", "create_task", "reply"] as const)
    expect(decideToolCall(channel, tool).type).toBe("execute");
  expect(decideToolCall(channel, "delete_records").type).toBe("propose");
});

test("a private watch suggestion cannot bypass a standing report's single-use reservation", () => {
  const watch = { ...unattended, sessionKind: "subscription", privateDestination: true } as const;
  expect(decideToolCall({ ...watch, needsReportApproval: true }, "reply").type).toBe("execute");
  expect(decideToolCall({ ...watch, needsReportApproval: false }, "reply").type).toBe("report");
});

test("weekly upkeep permits subscription edits and only the private digest", () => {
  const review = {
    ...unattended,
    review: "weekly",
    privateDestination: true,
  } as const;
  for (const tool of [
    "list_subscriptions",
    "subscribe",
    "update_subscription",
    "unsubscribe",
  ] as const)
    expect(decideToolCall(review, tool).type).toBe("execute");
  for (const tool of [
    "list_notifications",
    "wake_me",
    "create_task",
    "delete_records",
    "upload_file",
  ] as const)
    expect(decideToolCall(review, tool).type).toBe("refuse");
  expect(decideToolCall({ ...review, proactiveEnabled: false }, "subscribe").type).toBe("refuse");
  expect(decideToolCall(review, "reply").type).toBe("digest");
  expect(decideToolCall(review, "reply", { topLevel: true }).type).toBe("refuse");
  expect(decideToolCall({ ...review, privateDestination: false }, "reply").type).toBe("refuse");
  expect(decideToolCall({ ...review, review: "setup" }, "list_notifications").type).toBe("execute");
});
