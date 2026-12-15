import { toolCallPolicy } from "./registry.ts";
import { expect, test } from "bun:test";

test("removing interactive-only gates keeps agent execution tools unavailable to interfaces", () => {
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
    expect(toolCallPolicy(name, "interface")).toBe("deny");
  }
});

test("only creating an agent and permanent deletions require automatic approval", () => {
  for (const name of ["create_agent", "delete_records", "delete_table_rows"] as const)
    expect(toolCallPolicy(name, "agent")).toBe("approval");
  for (const name of ["update_agent", "move_messages", "remove_message_attachments"] as const)
    expect(toolCallPolicy(name, "agent")).toBe("allow");
  for (const name of ["create_agent", "update_agent", "move_messages"] as const) {
    expect(toolCallPolicy(name, "interface")).toBe("deny");
  }
});
