import { needsLiveTurn } from "./handlers";
import { approvalNeeded, levelGate, writeGate } from "./write-gate";
import { expect, test } from "bun:test";

test("a handoff turn runs no write tool", () => {
  for (const tool of ["reply", "create_task", "delete_record"] as const)
    expect(writeGate({ handoff: true, kind: "interactive" }, tool)).toContain("save_handoff");
});

test("a background turn runs writes, but not live-turn tools", () => {
  const unattended = { kind: "unattended", handoff: false } as const;
  for (const tool of ["reply", "create_task", "update_company", "delete_record"] as const)
    expect(writeGate(unattended, tool)).toBeNull();
  for (const tool of ["attach_file", "share_record"] as const) {
    expect(writeGate(unattended, tool)).toBe(needsLiveTurn);
    expect(writeGate({ kind: "interactive", handoff: false }, tool)).toBeNull();
  }
});

test("a subscription's level decides which calls run, wait for the owner or fail", () => {
  const outcome = (level: Parameters<typeof levelGate>[0], tool: Parameters<typeof levelGate>[1]) =>
    levelGate(level, tool)?.type ?? "run";
  expect(outcome("observe", "get_record")).toBe("run");
  expect(outcome("observe", "reply")).toBe("refuse");
  expect(outcome("observe", "wake_me")).toBe("refuse");
  expect(outcome("report", "reply")).toBe("run");
  expect(outcome("report", "wake_me")).toBe("run");
  expect(outcome("report", "create_task")).toBe("refuse");
  expect(outcome("report", "start_helper")).toBe("refuse");
  expect(outcome("propose", "create_task")).toBe("propose");
  expect(outcome("propose", "start_helper")).toBe("refuse");
  // A call that only a live turn can make cannot wait as a proposal.
  expect(outcome("propose", "share_record")).toBe("refuse");
  expect(outcome("act", "create_task")).toBe("run");
  expect(outcome("act", "start_helper")).toBe("run");
});

test("below act, a subscription turn posts only to its destination", () => {
  const elsewhere = (level: Parameters<typeof levelGate>[0]) =>
    levelGate(level, "reply", { elsewhere: true })?.type ?? "run";
  expect(elsewhere("observe")).toBe("refuse");
  expect(elsewhere("report")).toBe("refuse");
  expect(elsewhere("propose")).toBe("refuse");
  expect(elsewhere("act")).toBe("run");
});

test("only deletions and message moves wait for the owner", () => {
  for (const tool of ["delete_record", "delete_table_rows", "move_messages"] as const)
    expect(approvalNeeded(tool)).toBe(true);
  for (const tool of ["create_task", "reply", "archive_record", "share_record"] as const)
    expect(approvalNeeded(tool)).toBe(false);
});
