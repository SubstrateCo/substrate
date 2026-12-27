import { mcpTools, toolCallPolicy, type McpToolName } from "./registry.ts";
import { expect, test } from "bun:test";

test("agent execution tools remain available to agents", () => {
  for (const name of [
    "create_channels",
    "upload_file",
    "attach_files",
    "share_records",
    "create_routine",
    "update_routine",
    "delete_routine",
  ] as const) {
    expect(toolCallPolicy(name, "agent")).toBe("allow");
  }
});

test("only creating an agent and permanent deletions require automatic approval", () => {
  // SAFETY: Object.keys reads the statically defined registry.
  const names = Object.keys(mcpTools) as McpToolName[];
  expect(names.filter((name) => toolCallPolicy(name, "agent") === "approval").toSorted()).toEqual([
    "create_agent",
    "delete_custom_rows",
    "delete_records",
  ]);
  for (const name of ["update_agent", "move_messages", "remove_message_attachments"] as const)
    expect(toolCallPolicy(name, "agent")).toBe("allow");
});
