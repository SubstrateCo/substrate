import { newId } from "@substrate/contracts/ids";

import { sql } from "drizzle-orm";
import { uuid } from "drizzle-orm/pg-core";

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
