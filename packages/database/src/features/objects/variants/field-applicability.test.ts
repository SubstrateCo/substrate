import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { taskVariantFieldApplies, type TaskVariantFields } from "./field-applicability";
import { describe, expect, test } from "bun:test";

describe("task variant field applicability", () => {
  const projectId = "00000000-0000-4000-8000-000000000001";
  const defaultId = standardTaskConfiguration(projectId).catalog.defaultVariantId!;
  const scope: TaskVariantFields = {
    projectId,
    selection: null,
    variants: [
      { id: defaultId, fields: ["default", "shared"] },
      { id: "other", fields: ["other", "shared"] },
    ],
  };

  test("fields without variant ownership remain applicable", () => {
    expect(taskVariantFieldApplies(undefined, "field")).toBe(true);
    expect(taskVariantFieldApplies(null, "field")).toBe(true);
    expect(taskVariantFieldApplies(scope, "unassigned")).toBe(true);
  });

  test("missing selections use the standard task default", () => {
    expect(taskVariantFieldApplies(scope, "default")).toBe(true);
    expect(taskVariantFieldApplies(scope, "other")).toBe(false);
    expect(taskVariantFieldApplies(scope, "shared")).toBe(true);
  });

  test("explicit selections override the default", () => {
    const selected = { ...scope, selection: "other" };
    expect(taskVariantFieldApplies(selected, "default")).toBe(false);
    expect(taskVariantFieldApplies(selected, "other")).toBe(true);
    expect(taskVariantFieldApplies(selected, "shared")).toBe(true);
  });

  test("unknown selections exclude owned fields but not unassigned fields", () => {
    const selected = { ...scope, selection: "missing" };
    expect(taskVariantFieldApplies(selected, "default")).toBe(false);
    expect(taskVariantFieldApplies(selected, "unassigned")).toBe(true);
  });
});
