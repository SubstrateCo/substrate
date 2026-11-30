import { needsLiveTurn } from "./handlers";
import { approvalNeeded, writeGate } from "./write-gate";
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

test("only deletions and message moves wait for the owner", () => {
  for (const tool of ["delete_record", "delete_table_rows", "move_messages"] as const)
    expect(approvalNeeded(tool)).toBe(true);
  for (const tool of ["create_task", "reply", "archive_record", "share_record"] as const)
    expect(approvalNeeded(tool)).toBe(false);
});
