import { isInTransaction, type DatabaseExecutor } from "../../../executor";
import type { ExtensionColumn } from "../../extensions/types";
import { workspaceFieldStatement, type WorkspaceObject } from "./plan";
import { sql } from "drizzle-orm";

/** The authenticated catalog transaction claims the revision and supplies only new fields.
 * Let errors abort that transaction so the catalog and physical columns roll back together.
 */
export async function applyWorkspaceFields(
  db: DatabaseExecutor,
  organizationId: string,
  key: WorkspaceObject,
  fields: readonly ExtensionColumn[],
) {
  if (!isInTransaction(db)) throw new Error("Workspace DDL requires a catalog transaction.");
  const statement = workspaceFieldStatement(organizationId, key, fields);
  if (!statement) return;

  const [previous] = await db.execute<{ lock: string; statement: string }>(sql`
    SELECT current_setting('lock_timeout') AS lock, current_setting('statement_timeout') AS statement
  `);
  await db.execute(sql`
    SELECT set_config('lock_timeout', '1s', true), set_config('statement_timeout', '5s', true)
  `);
  await db.execute(statement);
  await db.execute(sql`
    SELECT set_config('lock_timeout', ${previous!.lock}, true),
           set_config('statement_timeout', ${previous!.statement}, true)
  `);
}
