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
    expect(input.type === "select" && input.options[1].id).not.toBe(kept);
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
});
