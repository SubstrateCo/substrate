import { newId } from "@substrate/contracts/ids";

import { sql, type SQLWrapper } from "drizzle-orm";
import { uuid } from "drizzle-orm/pg-core";

export const isUuid = (id: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

/** Preserve id::text equality for mixed keys while leaving the UUID index usable. */
export function canonicalUuid(value: SQLWrapper) {
  return sql`substring(${value} from '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')::uuid`;
}

/** The smallest UUIDv7 of a millisecond: every ID made before `time` sorts below it. */
export function firstIdAt(time: Date) {
  const ms = time.getTime().toString(16).padStart(12, "0");
  return `${ms.slice(0, 8)}-${ms.slice(8)}-7000-8000-000000000000`;
}

export const idColumn = (name = "id") =>
  uuid(name)
    .primaryKey()
    .default(sql`uuidv7()`)
    .$defaultFn(newId);
