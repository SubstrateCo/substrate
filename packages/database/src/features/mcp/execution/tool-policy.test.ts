import { needsLiveTurn } from "../handlers";
import { decideToolCall } from "./tool-policy";
import { expect, test } from "bun:test";

const interactive = { handoff: false, kind: "interactive", sessionKind: "dm" } as const;
const unattended = { ...interactive, kind: "unattended" } as const;

test("independent subscription work obeys current autonomy without relaxing mandatory approvals", () => {
  const watch = { ...unattended, sessionKind: "subscription" } as const;
  expect(decideToolCall({ ...watch, autonomy: "suggest" }, "get_record").type).toBe("refuse");
  expect(decideToolCall({ ...watch, autonomy: "prepare" }, "get_record").type).toBe("execute");
  expect(decideToolCall({ ...watch, autonomy: "prepare" }, "create_task").type).toBe("propose");
  expect(decideToolCall({ ...watch, autonomy: "act" }, "create_task").type).toBe("execute");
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

test("background work retains ordinary writes and approval rules, but not live-turn tools", () => {
  for (const tool of ["reply", "create_task", "update_company"] as const)
    expect(decideToolCall(unattended, tool)).toEqual({ type: "execute" });
  expect(decideToolCall(unattended, "delete_records")).toEqual({ type: "propose" });
  for (const tool of ["attach_file", "share_record"] as const) {
    expect(decideToolCall(unattended, tool)).toEqual({ type: "refuse", message: needsLiveTurn });
    expect(decideToolCall(interactive, tool)).toEqual({ type: "execute" });
  }
  expect(decideToolCall(unattended, "create_routine").type).toBe("refuse");
  expect(decideToolCall(interactive, "create_routine").type).toBe("execute");
});

test("deletions and message moves propose; ordinary writes execute", () => {
  for (const tool of ["delete_records", "delete_table_rows", "move_messages"] as const)
    expect(decideToolCall(interactive, tool)).toEqual({ type: "propose" });
  for (const tool of ["create_task", "reply", "archive_record", "share_record"] as const)
    expect(decideToolCall(interactive, tool)).toEqual({ type: "execute" });
});
