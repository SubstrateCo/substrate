import {
  columnsSchema,
  cellReferences,
  columnDefinition,
  mutateRows,
  queryRows,
  rowCells,
  canTitleRows,
  validateCellValue,
  writtenCellValue,
  type TableColumn,
} from "./input.ts";
import { expect, test } from "bun:test";

const id = crypto.randomUUID();
const column = (type: TableColumn["type"], extra = {}) =>
  columnDefinition.parse({ id, name: "Field", type, ...extra });

test("row batches and query pages remain bounded independently of table size", () => {
  const write = {
    requestId: crypto.randomUUID(),
    tableId: crypto.randomUUID(),
    expectedSchemaVersion: 1,
    mutations: Array.from({ length: 100 }, () => ({ action: "create" as const })),
  };
  expect(mutateRows.parse(write).mutations).toHaveLength(100);
  expect(() => mutateRows.parse({ ...write, mutations: [] })).toThrow();
  expect(() =>
    mutateRows.parse({ ...write, mutations: [...write.mutations, { action: "create" }] }),
  ).toThrow();
  expect(queryRows.parse({ tableId: write.tableId, limit: 100 }).limit).toBe(100);
  for (const limit of [0, 101])
    expect(() => queryRows.parse({ tableId: write.tableId, limit })).toThrow();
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
  expect(column("record", { types: ["actor"] })).toMatchObject({ types: ["actor"] });
  expect(() => column("record", { types: ["company", "company"] })).toThrow();
  const first = crypto.randomUUID();
  const second = crypto.randomUUID();
  const single = column("record", { types: ["company", "task"] });
  expect(validateCellValue(single, [first])).toEqual([first]);
  expect(() => validateCellValue(single, [first, second])).toThrow();
  const several = column("record", { types: ["company"], multiple: true });
  expect(validateCellValue(several, [first, second])).toEqual([first, second]);
});

test("a record cell is read as references and written back as their IDs", () => {
  const entityId = crypto.randomUUID();
  const read = [{ entityType: "company" as const, entityId, title: null }];
  expect(cellReferences(read)).toEqual(read);
  expect(writtenCellValue(read)).toEqual([entityId]);
  expect(cellReferences(["a"])).toEqual([]);
  expect(writtenCellValue("Plain text")).toBe("Plain text");
  expect(writtenCellValue(undefined)).toBeUndefined();
});

test("lookup cells read as formatted strings and cannot be written", () => {
  const lookup = column("lookup", { referenceFieldId: crypto.randomUUID(), targetFieldId: "name" });
  expect(rowCells.parse({ [id]: "First, Second" })).toEqual({ [id]: "First, Second" });
  expect(rowCells.safeParse({ [id]: { type: "lookup", values: ["First"] } }).success).toBe(false);
  expect(() => validateCellValue(lookup, "First")).toThrow("Lookup fields are read-only.");
  expect(canTitleRows(lookup)).toBe(false);
});

test("a retired column cannot title rows or accept edits", () => {
  const retired = column("text", { retired: true });
  expect(canTitleRows(retired)).toBe(false);
  expect(() => validateCellValue(retired, "edit")).toThrow("Retired fields are read-only.");
});
