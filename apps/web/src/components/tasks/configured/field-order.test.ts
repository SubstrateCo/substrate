import type { TaskField } from "@substrate/contracts/tasks/configuration";

import { orderedTaskFields } from "./field-order";
import { expect, test } from "bun:test";

test("task field presentation follows variant order before named unconfigured fields regardless of storage order", () => {
  const fields: TaskField[] = [
    { id: "z", name: "Alpha", type: "text" },
    { id: "a", name: "Zulu", type: "text" },
    { id: "d", name: "Delta", type: "text" },
    { id: "b", name: "Beta", type: "text" },
  ];
  const configured = [{ fieldId: "a" }, { fieldId: "missing" }, { fieldId: "z" }];
  const before = [...fields];
  expect(orderedTaskFields(fields, configured).map((field) => field.name)).toEqual([
    "Zulu",
    "Alpha",
    "Beta",
    "Delta",
  ]);
  expect(orderedTaskFields(fields.toReversed(), configured).map((field) => field.name)).toEqual([
    "Zulu",
    "Alpha",
    "Beta",
    "Delta",
  ]);
  expect(fields).toEqual(before);
});

test("task field presentation without configured order uses names with a stable tie break", () => {
  const fields: TaskField[] = [
    { id: "b", name: "Estimate", type: "number" },
    { id: "z", name: "Brief", type: "text" },
    { id: "a", name: "Estimate", type: "number" },
  ];
  expect(orderedTaskFields(fields).map((field) => field.id)).toEqual(["z", "a", "b"]);
  expect(orderedTaskFields(fields.toReversed()).map((field) => field.id)).toEqual(["z", "a", "b"]);
});
