import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { addTaskField, changeTaskFieldType } from "./field-draft";
import { describe, expect, test } from "bun:test";

describe("task configuration draft", () => {
  test("new fields apply to the default type, not every type", () => {
    const configuration = standardTaskConfiguration(crypto.randomUUID());
    configuration.catalog.variants.push({ id: crypto.randomUUID(), name: "Bug", fields: [] });
    const field = { id: crypto.randomUUID(), name: "Estimate", type: "number" as const };

    const next = addTaskField(configuration, field);

    expect(next.fields).toEqual([field]);
    expect(next.catalog.variants[0]!.fields).toEqual([{ fieldId: field.id }]);
    expect(next.catalog.variants[1]!.fields).toEqual([]);
    expect(configuration.catalog.variants[0]!.fields).toEqual([]);
  });

  test("changing field type is blocked until defaults are explicitly cleared", () => {
    const configuration = standardTaskConfiguration(crypto.randomUUID());
    const fieldId = crypto.randomUUID();
    const otherId = crypto.randomUUID();
    configuration.fields = [{ id: fieldId, name: "Estimate", type: "text" }];
    configuration.catalog.variants[0]!.fields = [
      { fieldId, required: true, defaultValue: "two" },
      { fieldId: otherId, defaultValue: "unchanged" },
    ];

    const next = changeTaskFieldType(configuration, {
      ...configuration.fields[0]!,
      type: "number",
    });

    expect(next.fields[0]!.type).toBe("text");
    expect(next.catalog.variants[0]!.fields).toEqual([
      { fieldId, required: true, defaultValue: "two" },
      { fieldId: otherId, defaultValue: "unchanged" },
    ]);
    expect(configuration.catalog.variants[0]!.fields[0]!.defaultValue).toBe("two");
  });

  test("changing a new field without defaults preserves requirements and unrelated draft changes", () => {
    const configuration = standardTaskConfiguration(crypto.randomUUID());
    const fieldId = crypto.randomUUID();
    configuration.fields = [{ id: fieldId, name: "Estimate", type: "text" }];
    configuration.catalog.variants[0]!.fields = [{ fieldId, required: true }];
    configuration.catalog.variants[0]!.name = "Concurrent rename";
    const next = changeTaskFieldType(configuration, {
      ...configuration.fields[0]!,
      type: "number",
    });
    expect(next.fields[0]!.type).toBe("number");
    expect(next.catalog.variants[0]!.fields).toEqual([{ fieldId, required: true }]);
    expect(next.catalog.variants[0]!.name).toBe("Concurrent rename");
  });
});
