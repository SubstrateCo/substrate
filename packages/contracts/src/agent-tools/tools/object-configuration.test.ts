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
const { canEdit, revision, catalogRevision, extensionSchemaVersion, ...taskConfiguration } =
  standardTaskConfiguration(scopeId);
const nativeConfiguration = { ...taskConfiguration, expectedRevision: 0 };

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
  expect(
    readObjectConfiguration.safeParse({
      objectKey: "task",
      scopeId: "00000000-0000-0000-0000-000000000000",
    }).success,
  ).toBe(false);
});

test("table configuration rejects native task fields and negative revisions", () => {
  const input = {
    requestId,
    objectKey: "table_row" as const,
    scopeId,
    configuration: { expectedRevision: 0, catalog },
  };
  expect(
    publishObjectConfiguration.safeParse({ ...input, configuration: nativeConfiguration }).success,
  ).toBe(false);
  expect(
    publishObjectConfiguration.safeParse({
      ...input,
      configuration: { catalog, expectedRevision: -1 },
    }).success,
  ).toBe(false);
});

test("publication rejects caller-controlled risk, approvals and read-only revision fields", () => {
  const input = {
    requestId,
    objectKey: "task",
    scopeId,
    configuration: nativeConfiguration,
  };
  expect(publishObjectConfiguration.safeParse(input).success).toBe(true);
  for (const extra of [{ destructive: false }, { approved: true }, { approval: "none" }]) {
    expect(publishObjectConfiguration.safeParse({ ...input, ...extra }).success).toBe(false);
    expect(
      publishObjectConfiguration.safeParse({
        ...input,
        configuration: { ...nativeConfiguration, ...extra },
      }).success,
    ).toBe(false);
  }
  expect(
    publishObjectConfiguration.safeParse({
      ...input,
      configuration: {
        ...nativeConfiguration,
        canEdit,
        revision,
        catalogRevision,
        extensionSchemaVersion,
      },
    }).success,
  ).toBe(false);
  const field = { id: requestId, type: "text", name: "Country" };
  for (const override of [{ requiredForIdentity: false }, { canDelete: true }]) {
    expect(
      publishObjectConfiguration.safeParse({
        ...input,
        configuration: { ...nativeConfiguration, fields: [{ ...field, ...override }] },
      }).success,
    ).toBe(false);
  }
});
