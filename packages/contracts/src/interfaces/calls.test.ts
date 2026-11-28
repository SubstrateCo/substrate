import { mcpTools, toolCallPolicy, type McpToolName } from "../agent-tools/tools/registry.ts";
import type { ToolDefinition } from "../agent-tools/tools/shared.ts";
import {
  interfaceCall,
  interfaceReadTools,
  interfaceWriteTools,
  isInterfaceTool,
  isInterfaceWriteTool,
} from "./calls.ts";
import { expect, test } from "bun:test";

// SAFETY: these names are the keys of the shared registry.
const toolNames = Object.keys(mcpTools) as McpToolName[];

test("the shared tool policy drives interface validation and read/write budgets", () => {
  for (const name of toolNames) {
    const tool: ToolDefinition = mcpTools[name];
    const available = toolCallPolicy(name, "interface") === "allow";
    expect(isInterfaceTool(name)).toBe(available);
    expect(
      interfaceCall.safeParse({
        organizationId: "org",
        interfaceId: "0193a5e0-0000-7000-8000-000000000001",
        version: 1,
        tool: name,
        input: {},
      }).success,
    ).toBe(available);
    if (!isInterfaceTool(name)) continue;
    expect(isInterfaceWriteTool(name)).toBe(!tool.readOnly);
    expect(interfaceReadTools.includes(name)).toBe(tool.readOnly);
    expect(interfaceWriteTools.includes(name)).toBe(!tool.readOnly);
  }
});

test("interface tools cannot need an agent turn, owner approval or agent publishing", () => {
  for (const name of toolNames) {
    const tool: ToolDefinition = mcpTools[name];
    if (!isInterfaceTool(name)) continue;
    expect(mcpTools[name].scope).toBe("server");
    expect(tool.approval).toBeUndefined();
    expect(tool.agentOnly).toBeUndefined();
    expect(tool.liveTurnOnly).toBeUndefined();
    expect(tool.ownWork).toBeUndefined();
    expect(
      tool.publishes?.filter((entry) => entry.kind === "message" || entry.kind === "request") ?? [],
    ).toEqual([]);
  }
});

test("workspace reads and ordinary writes work without interface opt-in", () => {
  for (const tool of [
    "list_calendars",
    "get_table",
    "create_table",
    "create_crm_contact",
  ] as const) {
    expect(toolCallPolicy(tool, "agent")).toBe("allow");
    expect(toolCallPolicy(tool, "interface")).toBe("allow");
  }
});

test("an approval-required tool is proposed by agents and denied to interfaces", () => {
  for (const tool of [
    "delete_task",
    "delete_table_rows",
    "share_table",
    "share_interface",
  ] as const) {
    expect(toolCallPolicy(tool, "agent")).toBe("approval");
    expect(toolCallPolicy(tool, "interface")).toBe("deny");
  }
});

test("agent-only and device tools never become interface tools, even when read-only", () => {
  for (const tool of ["get_me", "reply", "list_helpers", "list_routines", "save_handoff"] as const)
    expect(toolCallPolicy(tool, "interface")).toBe("deny");
});
