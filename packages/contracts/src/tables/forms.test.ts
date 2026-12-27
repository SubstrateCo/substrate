import { columnFormSchema, columnFormValues, toColumnInput } from "./forms.ts";
import { describe, expect, test } from "bun:test";

const id = "00000000-0000-4000-8000-000000000001";
const kept = "00000000-0000-4000-8000-000000000002";

function issuePaths(values: ReturnType<typeof columnFormValues>) {
  const result = columnFormSchema.safeParse(values);
  return result.success ? [] : result.error.issues.map((issue) => issue.path.join("."));
}

describe("column form", () => {
  test("option lines keep saved option IDs by position and drop blank lines", () => {
    const input = toColumnInput(
      { ...columnFormValues(undefined, id), type: "select", optionsText: " Won \n\nLost\n" },
      [{ id: kept }],
    );
    expect(input).toMatchObject({
      type: "select",
      options: [{ id: kept, name: "Won" }, { name: "Lost" }],
    });
    expect(input.type === "select" && input.options[1]!.id).not.toBe(kept);
  });

  test("swapping saved option labels renames both positions without moving their IDs", () => {
    const saved = [
      { id: kept, name: "Won" },
      { id: "00000000-0000-4000-8000-000000000003", name: "Lost" },
    ];
    const input = toColumnInput(
      { ...columnFormValues(undefined, id), type: "select", optionsText: "Lost\nWon" },
      saved,
    );
    expect(input).toMatchObject({
      options: [
        { id: kept, name: "Lost" },
        { id: saved[1]!.id, name: "Won" },
      ],
    });
  });

  test("only currency format sends a currency code", () => {
    const values = { ...columnFormValues(undefined, id), type: "number" as const };
    expect(toColumnInput(values)).toMatchObject({ currency: undefined });
    expect(toColumnInput({ ...values, format: "currency" })).toMatchObject({ currency: "USD" });
  });

  test("contract issues land on the field that shows them", () => {
    const values = { ...columnFormValues(undefined, id), name: "Stage" };
    expect(issuePaths({ ...values, name: " " })).toEqual(["name"]);
    expect(issuePaths({ ...values, type: "number", format: "currency", currency: "XYZ" })).toEqual([
      "currency",
    ]);
    expect(issuePaths({ ...values, type: "record" })).toEqual(["types"]);
    expect(issuePaths({ ...values, type: "select", optionsText: "x".repeat(101) })).toEqual([
      "optionsText",
    ]);
    expect(issuePaths(values)).toEqual([]);
  });

  test("record forms retain the exact table target and retirement state", () => {
    const targetTableId = crypto.randomUUID();
    const values = {
      ...columnFormValues(undefined, id),
      name: "Related",
      type: "record" as const,
      types: ["table_row" as const],
      targetTableId,
      retired: true,
    };
    expect(toColumnInput(values)).toMatchObject({
      types: ["table_row"],
      targetTableId,
      retired: true,
    });
    expect(issuePaths(values)).toEqual([]);
    expect(issuePaths({ ...values, targetTableId: undefined })).toEqual(["targetTableId"]);
  });

  test("lookup forms retain their source reference and target field", () => {
    const values = {
      ...columnFormValues(undefined, id),
      name: "Account",
      type: "lookup" as const,
      referenceFieldId: kept,
      targetFieldId: "name",
    };
    expect(toColumnInput(values)).toMatchObject({
      type: "lookup",
      referenceFieldId: kept,
      targetFieldId: "name",
    });
    expect(issuePaths(values)).toEqual([]);
    expect(issuePaths({ ...values, targetFieldId: "" })).toEqual(["targetFieldId"]);
  });
});
