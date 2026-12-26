import type { ObjectFieldDefinition } from "@substrate/contracts/objects/fields";

import type { ObjectReference } from "../api";

/** Internal metadata remains in the existing JSONB definition, not the public column contract. */
export type ExtensionColumn = ObjectFieldDefinition & { reference?: ObjectReference };

export function extensionReference(field: ExtensionColumn): ObjectReference | undefined {
  if (field.type !== "record") return undefined;
  return (
    field.reference ?? {
      target: field.targetTableId
        ? { type: "table", tableId: field.targetTableId }
        : { type: "entities", types: field.types },
      inverse: "referenced_by_extension",
    }
  );
}

export function extensionReferenceKind(field: ExtensionColumn) {
  const reference = extensionReference(field);
  return reference?.target.type === "table" ? `record:${reference.target.tableId}` : "record";
}
