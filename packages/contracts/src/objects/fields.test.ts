import {
  changeObjectFieldAvailabilityInput,
  columnDefinition,
  columnsSchema,
  fieldDeletionPolicy,
  validateCellValue,
  type ObjectFieldDefinition,
} from "./fields.ts";
import { expect, test } from "bun:test";

test("an arbitrary primary ID applies only within the definition that declares it", () => {
  const id = crypto.randomUUID();
  expect(fieldDeletionPolicy({ primaryFieldId: id }, id)).toEqual({
    requiredForIdentity: true,
    canDelete: false,
  });
  expect(fieldDeletionPolicy({ primaryFieldId: crypto.randomUUID() }, id)).toEqual({
    requiredForIdentity: false,
    canDelete: false,
  });
});

test("field availability changes require a supported object, explicit action and revision", () => {
  const input = {
    objectKey: "task",
    fieldId: "priority",
    expectedSchemaVersion: 0,
    action: "retire",
  } as const;
  expect(changeObjectFieldAvailabilityInput.parse(input)).toEqual(input);
  for (const change of [
    { objectKey: "calendar" },
    { action: "delete" },
    { expectedSchemaVersion: undefined },
    { expectedSchemaVersion: -1 },
    { requiredForIdentity: false },
    { owner: "workspace" },
    { objectKey: "company", projectEntityId: crypto.randomUUID() },
  ]) {
    expect(changeObjectFieldAvailabilityInput.safeParse({ ...input, ...change }).success).toBe(
      false,
    );
  }
});

const id = crypto.randomUUID();
const column = (type: ObjectFieldDefinition["type"], extra = {}) =>
  columnDefinition.parse({ id, name: "Field", type, ...extra });

test("column descriptions and record inverse names preserve explicit empty metadata", () => {
  expect(column("text", { description: "" })).toMatchObject({ description: "" });
  expect(column("text", { description: "A".repeat(2000) }).description).toHaveLength(2000);
  expect(() => column("text", { description: "A".repeat(2001) })).toThrow();
  expect(column("record", { types: ["company"], inverseName: "" })).toMatchObject({
    inverseName: "",
  });
  expect(column("record", { types: ["company"], inverseName: "A".repeat(100) })).toMatchObject({
    inverseName: "A".repeat(100),
  });
  expect(() => column("record", { types: ["company"], inverseName: "A".repeat(101) })).toThrow();
  expect(() => column("text", { inverseName: "Related" })).toThrow();
});

test("column formats require explicit currency and preserve percentage fractions", () => {
  expect(() => column("number", { format: "currency" })).toThrow();
  expect(() => column("number", { format: "currency", currency: "NOT" })).toThrow();
  const percent = column("number", { format: "percent", decimals: 1 });
  expect(validateCellValue(percent, 0.255)).toBe(0.255);
  expect(validateCellValue(column("number", { format: "currency", currency: "USD" }), 12.345)).toBe(
    12.345,
  );
  expect(() => validateCellValue(percent, "25%")).toThrow();
  expect(() => validateCellValue(percent, Number.POSITIVE_INFINITY)).toThrow();
});

test("rows need no title and distinguish missing values, zero and false", () => {
  expect(columnsSchema.parse([])).toEqual([]);
  expect(validateCellValue(column("text"), "")).toBe("");
  expect(validateCellValue(column("number"), 0)).toBe(0);
  expect(validateCellValue(column("checkbox"), false)).toBe(false);
  expect(() => validateCellValue(column("checkbox"), 0)).toThrow();
});

test("dates are real dates and date-times must include an offset", () => {
  expect(validateCellValue(column("date"), "2028-02-29")).toBe("2028-02-29");
  expect(() => validateCellValue(column("date"), "2027-02-29")).toThrow();
  expect(() => validateCellValue(column("datetime"), "2026-12-02T09:00:00")).toThrow();
  expect(validateCellValue(column("datetime"), "2026-12-02T09:00:00+02:00")).toBe(
    "2026-12-02T07:00:00.000Z",
  );
});

test("actor values use stable IDs with explicit single/multiple cardinality", () => {
  const first = crypto.randomUUID();
  const second = crypto.randomUUID();
  expect(validateCellValue(column("actor"), [first])).toEqual([first]);
  expect(() => validateCellValue(column("actor"), [first, second])).toThrow();
  expect(validateCellValue(column("actor", { multiple: true }), [first, second])).toEqual([
    first,
    second,
  ]);
  expect(() => validateCellValue(column("actor", { multiple: true }), [first, first])).toThrow();
});

test("select values must belong to the column and links use safe protocols", () => {
  const option = { id: crypto.randomUUID(), name: "Ready" };
  expect(validateCellValue(column("select", { options: [option] }), option.id)).toBe(option.id);
  expect(() =>
    validateCellValue(column("select", { options: [option] }), crypto.randomUUID()),
  ).toThrow();
  expect(() =>
    validateCellValue(column("multi_select", { options: [option] }), [option.id, option.id]),
  ).toThrow();
  expect(() => validateCellValue(column("url"), "javascript:alert(1)")).toThrow();
  expect(validateCellValue(column("url"), "https://example.com")).toBe("https://example.com");
});

test("duplicate column identities are rejected", () => {
  expect(() => columnsSchema.parse([column("text"), column("number")])).toThrow();
});

test("record columns name linkable record types and hold record IDs with explicit cardinality", () => {
  expect(() => column("record", { types: [] })).toThrow();
  expect(() => column("record", { types: ["actor", "company"] })).toThrow();
  expect(() => column("record", { types: ["company", "company"] })).toThrow();
  const first = crypto.randomUUID();
  const second = crypto.randomUUID();
  const single = column("record", { types: ["company", "task"] });
  expect(validateCellValue(single, [first])).toEqual([first]);
  expect(() => validateCellValue(single, [first, second])).toThrow();
  const several = column("record", { types: ["company"], multiple: true });
  expect(validateCellValue(several, [first, second])).toEqual([first, second]);
});

test("lookup definitions accept a target field but never a written value", () => {
  const lookup = column("lookup", { referenceFieldId: crypto.randomUUID(), targetFieldId: "name" });
  expect(() => validateCellValue(lookup, "copy")).toThrow();
  expect(() => column("lookup", { referenceFieldId: "name", targetFieldId: "" })).toThrow();
});

test("table row references require one exact table and cannot mix record types", () => {
  const targetTableId = crypto.randomUUID();
  expect(column("record", { types: ["table_row"], targetTableId })).toMatchObject({
    types: ["table_row"],
    targetTableId,
  });
  for (const extra of [
    { types: ["table_row"] },
    { types: ["table_row"], targetTableId: "not-a-uuid" },
    { types: ["task", "table_row"], targetTableId },
    { types: ["table_row", "table_row"], targetTableId },
    { types: ["task"], targetTableId },
    { types: ["actor"], targetTableId },
  ]) {
    expect(() => column("record", extra)).toThrow();
  }
});

test("retired fields keep their definition but reject writes until restored", () => {
  const retired = column("text", { retired: true });
  expect(retired.retired).toBe(true);
  expect(() => validateCellValue(retired, "changed")).toThrow("Retired fields are read-only.");
  expect(validateCellValue({ ...retired, retired: false }, "changed")).toBe("changed");
});
