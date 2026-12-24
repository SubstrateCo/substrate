import type { DatabaseExecutor } from "../../core/executor";
import { workspaceSchemaName } from "../../core/objects/storage/names";
import { sql } from "drizzle-orm";

/** Trusted lifecycle only. New organizations run the same operation through their insert trigger. */
export async function provisionWorkspaceTables(db: DatabaseExecutor, organizationId: string) {
  const name = workspaceSchemaName({ organizationId });
  await db.execute(sql`SELECT public.provision_workspace_tables(${organizationId}, ${name})`);
}
