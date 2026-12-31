import { standardTaskConfiguration } from "../../tasks/configuration.ts";
import {
  objectConfigurationTools,
  publishObjectConfiguration,
  readObjectConfiguration,
} from "./object-configuration.ts";
import { toolCallPolicy } from "./registry.ts";
import { expect, test } from "bun:test";

const scopeId = "11111111-1111-4111-8111-111111111111";
const requestId = "22222222-2222-4222-8222-222222222222";
const catalog = { variants: [], lifecycles: [] };

test("configuration results reject a payload for the other object kind", () => {
  const task = standardTaskConfiguration(scopeId);
  const table = { catalog, revision: 0 };
  for (const tool of Object.values(objectConfigurationTools)) {
    expect(tool.output.safeParse({ objectKey: "task", scopeId, configuration: task }).success).toBe(
      true,
    );
    expect(
      tool.output.safeParse({ objectKey: "table_row", scopeId, configuration: table }).success,
    ).toBe(true);
    expect(
      tool.output.safeParse({ objectKey: "task", scopeId, configuration: table }).success,
    ).toBe(false);
    expect(
      tool.output.safeParse({ objectKey: "table_row", scopeId, configuration: task }).success,
    ).toBe(false);
  }
});

test("configuration tools remain available to agents and assistants", () => {
  for (const name of ["read_object_configuration", "publish_object_configuration"] as const) {
    expect(toolCallPolicy(name, "agent")).toBe("allow");
    expect(toolCallPolicy(name, "external")).toBe("allow");
  }
});

test("configuration scope uses a project, never a guessed default", () => {
  expect(readObjectConfiguration.safeParse({ objectKey: "task", scopeId }).success).toBe(true);
  expect(
    readObjectConfiguration.safeParse({
      objectKey: "task",
      scopeId: "00000000-0000-0000-0000-000000000000",
    }).success,
  ).toBe(false);
});

test("table configuration rejects native task fields", () => {
  const { catalog, layouts, layoutByVariant, positions, fields } =
    standardTaskConfiguration(scopeId);
  const nativeConfiguration = {
    catalog,
    layouts,
    layoutByVariant,
    positions,
    fields,
    expectedRevision: 0,
  };
  const input = {
    requestId,
    objectKey: "table_row" as const,
    scopeId,
    configuration: { expectedRevision: 0, catalog },
  };
  expect(
    publishObjectConfiguration.safeParse({ ...input, configuration: nativeConfiguration }).success,
  ).toBe(false);
  expect(publishObjectConfiguration.safeParse(input).success).toBe(true);
});
