import type { TaskField } from "@substrate/contracts/tasks/configuration";

export const fieldLabels = {
  text: "Text",
  number: "Number",
  boolean: "Checkbox",
  relation: "Relation",
  multiple: "Multiple relations",
  people: "People",
  lookup: "Lookup",
};

export function fieldKind(field: TaskField) {
  return field.type === "relation" && field.multiple ? "multiple" : field.type;
}

export function fieldTypeLabel(field: TaskField) {
  return fieldLabels[fieldKind(field)];
}

export function isScalarTaskField(field: TaskField) {
  return field.type === "text" || field.type === "number" || field.type === "boolean";
}
