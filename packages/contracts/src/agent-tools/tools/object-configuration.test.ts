import { standardTaskConfiguration } from "../../tasks/configuration.ts";
import {
  configurationDealScopeId,
  publishObjectConfiguration,
  readObjectConfiguration,
} from "./object-configuration.ts";
import { externalServerTools, leaseTools, mcpTools, toolCallPolicy } from "./registry.ts";
import { expect, test } from "bun:test";

const scopeId = "11111111-1111-4111-8111-111111111111";
const requestId = "22222222-2222-4222-8222-222222222222";
const catalog = { variants: [], lifecycles: [] };
const { canEdit, revision, catalogRevision, extensionSchemaVersion, ...taskConfiguration } =
  standardTaskConfiguration(scopeId);
const nativeConfiguration = { ...taskConfiguration, expectedRevision: 0 };

test("configuration tools exclude human-backed interfaces but remain available to agents and assistants", () => {
  for (const name of ["read_object_configuration", "publish_object_configuration"] as const) {
    expect(toolCallPolicy(name, "interface")).toBe("deny");
    expect(leaseTools("main", ["tasks"])).toContain(name);
    expect(externalServerTools(["tables"])).toContain(name);
    expect(toolCallPolicy(name, "agent")).toBe("allow");
    expect(toolCallPolicy(name, "external")).toBe("allow");
  }
});

test("configuration scope uses a project, table or the workspace deal catalog, never a guessed default", () => {
  for (const objectKey of ["task", "table_row"] as const) {
    expect(readObjectConfiguration.parse({ objectKey, scopeId })).toEqual({ objectKey, scopeId });
    expect(
      readObjectConfiguration.safeParse({ objectKey, scopeId: configurationDealScopeId }).success,
    ).toBe(false);
  }
  expect(
    readObjectConfiguration.parse({ objectKey: "deal", scopeId: configurationDealScopeId }),
  ).toEqual({ objectKey: "deal", scopeId: configurationDealScopeId });
  expect(readObjectConfiguration.safeParse({ objectKey: "deal", scopeId }).success).toBe(false);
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

test("other scoped catalogs require a revision and reject native task configuration", () => {
  for (const objectKey of ["deal", "table_row"] as const) {
    const input = {
      requestId,
      objectKey,
      scopeId: objectKey === "deal" ? configurationDealScopeId : scopeId,
      configuration: { expectedRevision: 0, catalog },
    };
    expect(publishObjectConfiguration.parse(input)).toEqual(input);
    expect(
      publishObjectConfiguration.safeParse({ ...input, configuration: nativeConfiguration })
        .success,
    ).toBe(false);
    for (const expectedRevision of [undefined, -1, 1.5])
      expect(
        publishObjectConfiguration.safeParse({
          ...input,
          configuration: { catalog, expectedRevision },
        }).success,
      ).toBe(false);
  }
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
