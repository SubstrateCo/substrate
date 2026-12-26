import { appIds } from "../../apps/index.ts";
import { describeComponents } from "../../interfaces/catalog.ts";
import { interfaceIconNames } from "../../interfaces/nodes.ts";
import { agentToolProvider } from "../provider.ts";
import { interfacesGuide } from "../skills/interfaces.ts";
import { enabledAppGuides, enabledStartupSkills } from "../skills/registry.ts";
import { operationCatalog } from "./operations.ts";
import { externalServerTools, leaseTools, mcpTools, toolApps } from "./registry.ts";
import { expect, test } from "bun:test";
import { z } from "zod";

test("Interfaces authoring stays available with optional apps disabled, with discovery and guidance", () => {
  const tools = ["list_interfaces", "create_interface", "update_interface"] as const;
  for (const names of [leaseTools("main"), externalServerTools([])]) {
    for (const name of tools) {
      expect(names).toContain(name);
      expect(toolApps(name)).toEqual([]);
    }
    expect(operationCatalog(names).subjects.get("interfaces")).toContainEqual({
      action: "update",
      name: "update_interface",
    });
  }
  expect(enabledAppGuides([])).toContain(interfacesGuide);
  expect(enabledStartupSkills([])).toContain(interfacesGuide.skill);
  expect(leaseTools("keeper", appIds)).toEqual(["update_memory"]);
});

test("Interface tools expose named object inputs and typed output fields for code callers", () => {
  const provider = agentToolProvider();
  for (const name of ["list_interfaces", "create_interface", "update_interface"] as const) {
    const tool = provider.describe(name)!;
    expect(z.toJSONSchema(tool.input, { io: "input" }).type).toBe("object");
    expect(tool.output).toBeDefined();
    expect(z.toJSONSchema(tool.output!).type).toBe("object");
  }
  const requestId = crypto.randomUUID();
  const root = { type: "Text", props: { text: "Synthetic example" } };
  const created = mcpTools.create_interface.input.parse({
    requestId,
    name: "Plan",
    definition: { root },
  });
  expect(created.definition.sources).toEqual([]);
  expect(created.description).toBe("");
  const update = mcpTools.update_interface.input.parse({
    requestId,
    interfaceId: crypto.randomUUID(),
    expectedVersion: 1,
    name: "Renamed",
  });
  expect(update).not.toHaveProperty("definition");
  expect(update).not.toHaveProperty("description");
  expect(mcpTools.update_interface.input.safeParse({ ...update, name: undefined }).success).toBe(
    false,
  );
  expect(
    mcpTools.create_interface.input.safeParse({
      ...created,
      definition: { root, script: "return {};" },
    }).success,
  ).toBe(false);
});

test("Interface writes declare source-table replay access even for a metadata-only update", () => {
  for (const tool of [mcpTools.create_interface, mcpTools.update_interface]) {
    expect(tool.shows).toContainEqual({ field: "definition.sources[].tableId", type: "table" });
    expect(tool.targets).toContainEqual({
      field: "definition.sources[].tableId",
      access: "view",
      type: "table",
    });
  }
  expect(mcpTools.create_interface.creates).toEqual({ field: "interfaceId", type: "interface" });
});

test("Interface sharing output distinguishes an unchanged grant from a limited shared view", () => {
  const common = { recordId: crypto.randomUUID(), actorId: crypto.randomUUID(), level: "view" };
  const missing = [{ tableId: null, name: null, optional: false, canGrant: false }];
  expect(
    mcpTools.share_record.output.parse({
      ...common,
      shared: false,
      review: { ready: false, missing },
    }),
  ).toMatchObject({ shared: false, review: { ready: false } });
  expect(
    mcpTools.share_record.output.parse({
      ...common,
      shared: true,
      review: { ready: true, missing: [{ ...missing[0], optional: true }] },
    }),
  ).toMatchObject({ shared: true, review: { ready: true } });
});

test("the Interface guide teaches bundled icons and viewer-authorized read-only computation", () => {
  const text = interfacesGuide.skill.content;
  const icons = describeComponents("icons").guide;
  for (const name of interfaceIconNames) expect(icons).toContain(name);
  expect(text).toContain("describe_interface_components");
  expect(text).toContain("preview_interface");
  expect(text).not.toContain(interfaceIconNames.join(", "));
  for (const phrase of [
    "data.items",
    "sources: []",
    "missing observations",
    "rowId, values",
    "column ID",
    "whole table",
    "fresh requestId",
    "accessible label",
  ])
    expect(text).toContain(phrase);
  for (const name of ["execute_interface", "mutate_interface", "share_interface"])
    expect(Object.hasOwn(mcpTools, name)).toBe(false);
});
