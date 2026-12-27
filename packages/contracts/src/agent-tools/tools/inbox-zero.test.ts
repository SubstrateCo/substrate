import { agentToolProvider } from "../provider.ts";
import { inboxZeroSkill } from "../skills/inbox-zero.ts";
import { enabledStartupSkills } from "../skills/registry.ts";
import { operationCatalog } from "./operations.ts";
import { externalServerTools, leaseTools, toolCallPolicy } from "./registry.ts";
import { expect, test } from "bun:test";
import { z } from "zod";

test("personal Inbox Zero tools are discoverable without optional apps, with owner-only configuration", () => {
  const names = leaseTools("main");
  expect(names).toContain("list_inbox_zero");
  expect(names).toContain("configure_inbox_zero");
  expect(operationCatalog(names).subjects.get("inbox zero")).toEqual([
    { action: "list", name: "list_inbox_zero" },
    { action: "configure", name: "configure_inbox_zero" },
  ]);
  expect(enabledStartupSkills([])).toContain(inboxZeroSkill);
  expect(externalServerTools([])).toContain("list_inbox_zero");
  expect(toolCallPolicy("configure_inbox_zero", "external")).toBe("deny");
});

test("MCP discovery exposes Inbox Zero fields as objects rather than action unions", () => {
  const provider = agentToolProvider();
  const input = z.toJSONSchema(provider.describe("configure_inbox_zero")!.input, { io: "input" });
  expect(input.type).toBe("object");
  expect(Object.keys(input.properties ?? {})).toEqual([
    "revision",
    "defaultView",
    "sources",
    "requestId",
  ]);
  const output = z.toJSONSchema(provider.describe("list_inbox_zero")!.output!);
  expect(output.type).toBe("object");
  expect(Object.keys(output.properties ?? {})).toEqual([
    "config",
    "total",
    "counts",
    "items",
    "nextCursor",
  ]);
});
