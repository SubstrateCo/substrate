import { toolCallPolicy } from "./registry.ts";
import { expect, test } from "bun:test";

test("agent execution tools remain available to agents", () => {
  for (const name of [
    "create_channel",
    "upload_file",
    "attach_file",
    "share_record",
    "create_routine",
    "update_routine",
    "delete_routine",
  ] as const) {
    expect(toolCallPolicy(name, "agent")).toBe("allow");
  }
});

test("only creating an agent and permanent deletions require automatic approval", () => {
  for (const name of ["create_agent", "delete_records", "delete_table_rows"] as const)
    expect(toolCallPolicy(name, "agent")).toBe("approval");
  for (const name of ["update_agent", "move_messages", "remove_message_attachments"] as const)
    expect(toolCallPolicy(name, "agent")).toBe("allow");
});
