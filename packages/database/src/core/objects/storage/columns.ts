import {
  validateCellValue,
  type CellValue,
  type ObjectFieldDefinition,
} from "@substrate/contracts/objects/fields";

import { ValidationError } from "../../../errors";
import { fieldColumnName } from "./names";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";

const scalarTypes = {
  text: sql`text`,
  url: sql`text`,
  number: sql`double precision`,
  checkbox: sql`boolean`,
  date: sql`date`,
  datetime: sql`timestamptz`,
  // Option IDs are case-sensitive. PostgreSQL's uuid type folds them to lowercase.
  select: sql`text`,
  multi_select: sql`text[]`,
};

/** JSON ->> already returns text. Cast other single values to their physical column type. */
export function castScalarText(type: Exclude<keyof typeof scalarTypes, "multi_select">, text: SQL) {
  if (type === "text" || type === "url" || type === "select") return text;
  return sql`(${text})::${scalarTypes[type]}`;
}

/** Use the same type for a physical column and the operands written to it. Null clears a cell. */
export function scalarColumn(field: ObjectFieldDefinition) {
  if (field.type === "lookup") throw new ValidationError("Lookups have no stored value.");
  if (field.type === "actor" || field.type === "record")
    throw new ValidationError("References require relationship storage.");
  const type = scalarTypes[field.type];
  const name = sql.identifier(fieldColumnName(field.id));
  return {
    field,
    name,
    type,
    value(this: void, input: CellValue | null) {
      if (input === null) return sql`NULL::${type}`;
      try {
        const parsed = validateCellValue(field, input);
        return sql`${sql.param(parsed)}::${type}`;
      } catch (error) {
        if (!(error instanceof z.ZodError)) throw error;
        throw new ValidationError(`Invalid value for "${field.name}".`);
      }
    },
  };
}
