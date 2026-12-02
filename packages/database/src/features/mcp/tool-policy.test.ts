import type { ServerToolName } from "@substrate/contracts/agent-tools/tools";
import type { SubscriptionLevel } from "@substrate/contracts/agent-work";

import { needsLiveTurn } from "./handlers";
import { decideToolCall, type ToolDecision } from "./tool-policy";
import { expect, test } from "bun:test";

const interactive = { handoff: false, kind: "interactive", sessionKind: "dm" } as const;
const unattended = { ...interactive, kind: "unattended" } as const;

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

test("subscription authority and normal tool policy produce one decision", () => {
  const cases: [SubscriptionLevel, ServerToolName, ToolDecision["type"]][] = [
    ["observe", "get_record", "execute"],
    ["observe", "reply", "refuse"],
    ["observe", "wake_me", "refuse"],
    ["report", "reply", "execute"],
    ["report", "wake_me", "execute"],
    ["report", "create_task", "refuse"],
    ["report", "start_helper", "refuse"],
    ["propose", "create_task", "propose"],
    ["propose", "start_helper", "refuse"],
    ["propose", "share_record", "refuse"],
    ["act", "create_task", "execute"],
    ["act", "start_helper", "execute"],
    ["act", "delete_records", "propose"],
    ["act", "share_record", "refuse"],
  ];
  for (const [level, tool, outcome] of cases)
    expect(decideToolCall(unattended, tool, { level }).type).toBe(outcome);
});

test("below act, subscriptions reply only to their destination", () => {
  for (const level of ["observe", "report", "propose", "act"] as const)
    expect(decideToolCall(unattended, "reply", { level, elsewhere: true }).type).toBe(
      level === "act" ? "execute" : "refuse",
    );
});

test("deletions and message moves propose; ordinary writes execute", () => {
  for (const tool of ["delete_records", "delete_table_rows", "move_messages"] as const)
    expect(decideToolCall(interactive, tool)).toEqual({ type: "propose" });
  for (const tool of ["create_task", "reply", "archive_record", "share_record"] as const)
    expect(decideToolCall(interactive, tool)).toEqual({ type: "execute" });
});
