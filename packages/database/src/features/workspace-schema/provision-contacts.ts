import type { DatabaseExecutor } from "../../core/executor";
import { workspaceSchemaName } from "../../core/objects/storage/names";
import { sql } from "drizzle-orm";

/** Trusted lifecycle only. Upgrade one workspace in the caller's transaction. */
export async function provisionWorkspaceContacts(db: DatabaseExecutor, organizationId: string) {
  const name = workspaceSchemaName({ organizationId });
  await db.execute(sql`SELECT public.provision_workspace_contacts(${organizationId}, ${name})`);
}
