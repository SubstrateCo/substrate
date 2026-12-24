import type { TaskField } from "@substrate/contracts/tasks/configuration";

export function isScalarTaskField(field: TaskField) {
  return ["text", "number", "boolean"].includes(field.type);
}

/** Definition storage order is not a presentation order. */
export function orderedTaskFields(
  fields: readonly TaskField[],
  configured: readonly { fieldId: string }[] = [],
) {
  const positions = new Map(configured.map((field, index) => [field.fieldId, index]));
  return fields.toSorted((left, right) => {
    const leftPosition = positions.get(left.id);
    const rightPosition = positions.get(right.id);
    if (leftPosition !== undefined || rightPosition !== undefined) {
      if (leftPosition === undefined) return 1;
      if (rightPosition === undefined) return -1;
      return leftPosition - rightPosition;
    }
    return left.name.localeCompare(right.name, "en") || left.id.localeCompare(right.id, "en");
  });
}
