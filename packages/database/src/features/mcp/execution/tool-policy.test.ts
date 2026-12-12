import { needsLiveTurn } from "../handlers";
import { decideToolCall } from "./tool-policy";
import { expect, test } from "bun:test";

const interactive = {
  handoff: false,
  kind: "interactive",
  sessionKind: "dm",
  addressed: true,
  privateDestination: true,
  autonomy: "prepare",
} as const;
const unattended = {
  ...interactive,
  kind: "unattended",
  addressed: false,
  privateDestination: false,
} as const;

test("independent subscription work obeys current autonomy without relaxing mandatory approvals", () => {
  const watch = {
    ...unattended,
    sessionKind: "subscription",
    resourceId: crypto.randomUUID(),
  } as const;
  const read = { recordId: watch.resourceId };
  expect(decideToolCall({ ...watch, autonomy: "suggest" }, "get_record", false, read).type).toBe(
    "refuse",
  );
  expect(decideToolCall(watch, "get_record", false, read).type).toBe("execute");
  expect(decideToolCall(watch, "get_record", false, { recordId: crypto.randomUUID() }).type).toBe(
    "refuse",
  );
  expect(decideToolCall({ ...watch, autonomy: "prepare" }, "create_task").type).toBe("propose");
  expect(decideToolCall({ ...watch, autonomy: "act" }, "create_task").type).toBe("propose");
  expect(decideToolCall({ ...watch, autonomy: "act" }, "delete_records").type).toBe("propose");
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

test("an automatic DM or thread continuation has no blanket write or publication grant", () => {
  for (const sessionKind of ["dm", "thread"] as const) {
    const automatic = { ...unattended, sessionKind };
    for (const tool of ["reply", "create_task", "update_company"] as const)
      expect(decideToolCall(automatic, tool)).toEqual({ type: "propose" });
    expect(decideToolCall({ ...automatic, privateDestination: true }, "reply").type).toBe(
      "execute",
    );
    expect(decideToolCall(automatic, "reply", true).type).toBe("refuse");
    expect(decideToolCall(automatic, "subscribe").type).toBe("refuse");
  }
  expect(decideToolCall(unattended, "delete_records")).toEqual({ type: "propose" });
  for (const tool of ["attach_file", "share_record"] as const) {
    expect(decideToolCall(unattended, tool)).toEqual({ type: "refuse", message: needsLiveTurn });
  }
  expect(decideToolCall(unattended, "create_routine").type).toBe("refuse");
  expect(decideToolCall(interactive, "create_routine").type).toBe("refuse");
});

test("addressing grants an in-place response, not arbitrary interactive initiative", () => {
  for (const tool of [
    "delete_records",
    "delete_table_rows",
    "move_messages",
    "create_task",
    "archive_record",
  ] as const)
    expect(decideToolCall(interactive, tool)).toEqual({ type: "propose" });
  const suggest = { ...interactive, autonomy: "suggest" } as const;
  expect(decideToolCall(suggest, "reply").type).toBe("execute");
  expect(decideToolCall(suggest, "reply", true).type).toBe("propose");
  expect(decideToolCall(suggest, "search").type).toBe("refuse");
  expect(decideToolCall(suggest, "upload_file").type).toBe("refuse");
  expect(decideToolCall({ ...suggest, sessionKind: "routine" }, "reply").type).toBe("report");
  expect(decideToolCall({ ...suggest, sessionKind: "routine" }, "search").type).toBe("refuse");
});

test("a private watch suggestion cannot bypass a standing report's single-use reservation", () => {
  const watch = { ...unattended, sessionKind: "subscription", privateDestination: true } as const;
  expect(decideToolCall({ ...watch, needsReportApproval: true }, "reply").type).toBe("execute");
  expect(decideToolCall({ ...watch, needsReportApproval: false }, "reply").type).toBe("report");
});

test("only the assigned task's progress can change independently at Act", () => {
  const task = {
    ...interactive,
    autonomy: "act",
    sessionKind: "task",
    resourceId: crypto.randomUUID(),
  } as const;
  const update = {
    taskId: task.resourceId,
    requestId: crypto.randomUUID(),
    changes: { status: "in_progress" },
  } as const;
  expect(decideToolCall(task, "update_task", false, update).type).toBe("execute");
  expect(
    decideToolCall(task, "update_task", false, { ...update, taskId: crypto.randomUUID() }).type,
  ).toBe("propose");
  expect(
    decideToolCall(task, "update_task", false, {
      ...update,
      changes: { ...update.changes, projectId: crypto.randomUUID() },
    }).type,
  ).toBe("propose");
  expect(decideToolCall({ ...task, autonomy: "prepare" }, "update_task", false, update).type).toBe(
    "propose",
  );
});

test("weekly upkeep permits subscription edits and only the private digest at Suggest", () => {
  const review = {
    ...unattended,
    autonomy: "suggest",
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
  expect(decideToolCall(review, "reply").type).toBe("digest");
  expect(decideToolCall(review, "reply", true).type).toBe("refuse");
  expect(decideToolCall({ ...review, privateDestination: false }, "reply").type).toBe("refuse");
  expect(decideToolCall({ ...review, review: "setup" }, "list_notifications").type).toBe("execute");
});
