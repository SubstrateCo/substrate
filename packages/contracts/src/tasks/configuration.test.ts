import {
  projectTaskConfiguration,
  publishProjectTaskConfiguration,
  readTaskPublication,
  standardTaskConfiguration,
  taskConfigurationRequest,
} from "./configuration.ts";
import { taskStatusValues } from "./status.ts";
import { expect, spyOn, test } from "bun:test";

const projectId = "00000000-0000-4000-8000-000000000001";

test("task publication transfers the normalized request once and validates direct edits", () => {
  const { catalog, layouts, layoutByVariant, positions, fields } =
    standardTaskConfiguration(projectId);
  const body = { catalog, layouts, layoutByVariant, positions, fields, expectedRevision: 0 };
  catalog.variants[0]!.name = "  Review  ";
  const request = taskConfigurationRequest.parse(body);
  catalog.variants[0]!.name = "";
  using parse = spyOn(publishProjectTaskConfiguration, "safeParse");
  expect(readTaskPublication(request)?.catalog.variants[0]!.name).toBe("Review");
  expect(parse).not.toHaveBeenCalled();
  expect(readTaskPublication(request)).toBeUndefined();
  expect(readTaskPublication(body)).toBeUndefined();
  expect(parse).toHaveBeenCalledTimes(1);
});

test("implicit task configuration is stable, unrestricted, and has the five native states", () => {
  const configuration = standardTaskConfiguration(projectId);
  expect(configuration).toEqual(standardTaskConfiguration(projectId));
  expect(configuration.revision).toBe(0);
  expect(configuration.catalogRevision).toBe(0);
  expect(configuration.fields).toEqual([]);
  const variant = configuration.catalog.variants[0]!;
  const lifecycle = configuration.catalog.lifecycles[0]!;
  expect(variant).toMatchObject({ name: "Task", lifecycleId: lifecycle.id, fields: [] });
  expect(configuration.catalog.defaultVariantId).toBe(variant.id);
  expect(lifecycle.states.map((state) => state.category)).toEqual([...taskStatusValues]);
  expect(lifecycle.transitions).toBeUndefined();
  expect(lifecycle.states.filter((state) => Object.hasOwn(state, "terminal"))).toEqual([]);
  expect(lifecycle.initialStateId).toBe(lifecycle.states[0]!.id);
  expect(configuration.layoutByVariant[variant.id]).toBe(configuration.layouts[0]!.id);
  expect(configuration.layouts[0]!.name).toBe("Standard");
  const {
    canEdit: _,
    extensionSchemaVersion: _extensionSchemaVersion,
    catalogRevision: _catalogRevision,
    revision,
    ...publish
  } = configuration;
  expect(publishProjectTaskConfiguration.parse({ ...publish, expectedRevision: revision })).toEqual(
    {
      ...publish,
      expectedRevision: 0,
    },
  );
});

test("task configuration schema versions are response-only metadata", () => {
  expect(
    projectTaskConfiguration.parse({
      ...standardTaskConfiguration(projectId),
      extensionSchemaVersion: 4,
    }).extensionSchemaVersion,
  ).toBe(4);
  const {
    canEdit: _canEdit,
    revision,
    extensionSchemaVersion: _extensionSchemaVersion,
    catalogRevision: _catalogRevision,
    ...configuration
  } = standardTaskConfiguration(projectId);
  const input = { ...configuration, expectedRevision: revision };
  expect(publishProjectTaskConfiguration.safeParse(input).success).toBe(true);
  expect(
    publishProjectTaskConfiguration.safeParse({ ...input, extensionSchemaVersion: 4 }).success,
  ).toBe(false);
  expect(publishProjectTaskConfiguration.safeParse({ ...input, catalogRevision: 4 }).success).toBe(
    false,
  );
});

test("implicit IDs differ between projects and returned configuration can be edited independently", () => {
  const first = standardTaskConfiguration(projectId);
  const second = standardTaskConfiguration("00000000-0000-4000-8000-000000000101");
  expect(first.catalog.defaultVariantId).not.toBe(second.catalog.defaultVariantId);
  first.layouts[0]!.sections[0]!.items.length = 0;
  expect(standardTaskConfiguration(projectId).layouts[0]!.sections[0]!.items).toContain("status");
});
