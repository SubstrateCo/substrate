import { columnDefinition } from "@substrate/contracts/tables/input";

import { ValidationError } from "../../errors";
import { planCellWrites, validateCellWrites } from "./cell-writes";
import { expect, test } from "bun:test";

test("cell plans preserve row, column and selection order without touching omitted cells", () => {
  const columns = ["First", "Second", "Omitted"].map((name) =>
    columnDefinition.parse({ id: crypto.randomUUID(), name, type: "actor", multiple: true }),
  );
  const [first, second] = columns;
  const writes = [
    {
      rowId: "new",
      set: { [second!.id]: ["b", "a"], [first!.id]: [] },
      clear: [],
      fresh: true,
    },
    { rowId: "existing", set: {}, clear: [second!.id], fresh: false },
  ];
  expect(
    planCellWrites(columns, writes).map(({ rowId, columnId, selected, write }) => ({
      rowId,
      columnId,
      selected,
      fresh: write.fresh,
    })),
  ).toEqual([
    { rowId: "new", columnId: first!.id, selected: [], fresh: true },
    { rowId: "new", columnId: second!.id, selected: ["b", "a"], fresh: true },
    { rowId: "existing", columnId: second!.id, selected: [], fresh: false },
  ]);
});

test("retired cells reject sets and clears while omitted values can stay", () => {
  const column = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Old notes",
    type: "text",
    retired: true,
  });
  expect(() => validateCellWrites([column], { [column.id]: "Changed" })).toThrow(ValidationError);
  expect(() => validateCellWrites([column], {}, [column.id])).toThrow(ValidationError);
  expect(() => validateCellWrites([column], {}, [], { [column.id]: "Preserved" })).not.toThrow();
});

test("lookup cells reject sets and clears", () => {
  const column = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Related title",
    type: "lookup",
    referenceFieldId: crypto.randomUUID(),
    targetFieldId: "title",
  });
  expect(() => validateCellWrites([column], { [column.id]: "Spoofed" })).toThrow(ValidationError);
  expect(() => validateCellWrites([column], {}, [column.id])).toThrow(ValidationError);
});

test("locked references can stay but cannot be removed or cleared", () => {
  const column = columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Projects",
    type: "record",
    types: ["project"],
    multiple: true,
  });
  const hidden = crypto.randomUUID();
  const visible = crypto.randomUUID();
  const before = {
    [column.id]: [
      { entityId: hidden, entityType: "project" as const, title: null },
      { entityId: visible, entityType: "project" as const, title: "Visible" },
    ],
  };
  expect(() => validateCellWrites([column], {}, [column.id], before)).toThrow(ValidationError);
  expect(() => validateCellWrites([column], { [column.id]: [visible] }, [], before)).toThrow(
    ValidationError,
  );
  expect(() => validateCellWrites([column], { [column.id]: [hidden] }, [], before)).not.toThrow();
  expect(() => validateCellWrites([column], {}, [], before)).not.toThrow();
});
