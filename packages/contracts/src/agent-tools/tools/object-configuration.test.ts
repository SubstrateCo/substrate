import { standardTaskConfiguration } from "../../tasks/configuration.ts";
import { publishObjectConfiguration, readObjectConfiguration } from "./object-configuration.ts";
import { externalServerTools, leaseTools, mcpTools, toolCallPolicy } from "./registry.ts";
import { expect, test } from "bun:test";

const scopeId = "11111111-1111-4111-8111-111111111111";
const requestId = "22222222-2222-4222-8222-222222222222";
const catalog = { variants: [], lifecycles: [] };
const { canEdit, revision, catalogRevision, extensionSchemaVersion, ...taskConfiguration } =
  standardTaskConfiguration(scopeId);
const nativeConfiguration = { ...taskConfiguration, expectedRevision: 0 };

test("configuration tools remain available to agents and assistants", () => {
  for (const name of ["read_object_configuration", "publish_object_configuration"] as const) {
    expect(leaseTools("main", ["tasks"])).toContain(name);
    expect(externalServerTools(["tasks"])).toContain(name);
    expect(toolCallPolicy(name, "agent")).toBe("allow");
    expect(toolCallPolicy(name, "external")).toBe("allow");
  }
});

test("configuration scope uses a project, never a guessed default", () => {
  for (const objectKey of ["task"] as const) {
    expect(readObjectConfiguration.parse({ objectKey, scopeId })).toEqual({ objectKey, scopeId });
    expect(
      readObjectConfiguration.safeParse({
        objectKey,
        scopeId: "00000000-0000-0000-0000-000000000000",
      }).success,
    ).toBe(false);
  }
  expect(readObjectConfiguration.safeParse({ objectKey: "contact", scopeId }).success).toBe(false);
  expect(readObjectConfiguration.safeParse({ objectKey: "task" }).success).toBe(false);
});

test("task publication preserves the complete native fields and layouts contract", () => {
  const input = {
    requestId,
    objectKey: "task" as const,
    scopeId,
    configuration: nativeConfiguration,
  };
  expect(publishObjectConfiguration.parse(input)).toEqual(input);
  expect(
    publishObjectConfiguration.safeParse({
      ...input,
      configuration: { expectedRevision: 0, catalog },
    }).success,
  ).toBe(false);
  expect(
    publishObjectConfiguration.safeParse({
      ...input,
      configuration: { ...nativeConfiguration, layouts: undefined },
    }).success,
  ).toBe(false);
});

test("table configuration accepts a versioned catalog, not native task fields", () => {
  const input = {
    requestId,
    objectKey: "table_row" as const,
    scopeId,
    configuration: { expectedRevision: 0, catalog },
  };
  expect(publishObjectConfiguration.parse(input)).toEqual(input);
  expect(
    publishObjectConfiguration.safeParse({ ...input, configuration: nativeConfiguration }).success,
  ).toBe(false);
  for (const expectedRevision of [undefined, -1, 1.5])
    expect(
      publishObjectConfiguration.safeParse({
        ...input,
        configuration: { catalog, expectedRevision },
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
  expect(publishObjectConfiguration.safeParse({ ...input, requestId: undefined }).success).toBe(
    false,
  );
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

test("read and publish results carry the configuration needed for the next edit", () => {
  for (const name of ["read_object_configuration", "publish_object_configuration"] as const) {
    const result = {
      objectKey: "task" as const,
      scopeId,
      configuration: standardTaskConfiguration(scopeId),
    };
    expect(mcpTools[name].output.parse(result)).toEqual(result);
  }
});
