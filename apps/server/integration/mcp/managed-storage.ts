import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

type StoredConnection = {
  encryptedSecret: string | null;
  revision: number;
};
type StoredGrant = { userId: string; encryptedGrant: string | null; version: number };
type StoredState = { stateHash: string; encryptedState: string };

// Playwright runs in Node; the database client requires Bun. Keep this inspection read-only.
export function managedStorage(organizationId: string, connectionId: string) {
  const script = `
    import { createDatabase } from "@substrate/database/trusted";
    import {
      managedMcpConnections, managedMcpGrants, managedMcpOAuthStates,
    } from "@substrate/database/schema";
    import { and, eq, sql } from "drizzle-orm";
    const { organizationId, connectionId } = JSON.parse(process.env.MANAGED_STORAGE_INPUT);
    const { db, close } = createDatabase({
      connectionString: process.env.INTEGRATION_DATABASE_URL,
      maxConnections: 1,
    });
    try {
      const result = await db.transaction(async (tx) => {
        await tx.execute(sql\`set transaction read only\`);
        const [connection] = await tx.select().from(managedMcpConnections).where(and(
          eq(managedMcpConnections.organizationId, organizationId),
          eq(managedMcpConnections.id, connectionId),
        ));
        const grants = await tx.select().from(managedMcpGrants).where(and(
          eq(managedMcpGrants.organizationId, organizationId),
          eq(managedMcpGrants.connectionId, connectionId),
        ));
        const states = await tx.select().from(managedMcpOAuthStates).where(and(
          eq(managedMcpOAuthStates.organizationId, organizationId),
          eq(managedMcpOAuthStates.connectionId, connectionId),
        ));
        return { connection, grants, states };
      });
      console.log(JSON.stringify(result));
    } finally {
      await close();
    }
  `;
  const output = execFileSync("bun", ["-e", script], {
    cwd: fileURLToPath(new URL("../..", import.meta.url)),
    env: {
      ...process.env,
      MANAGED_STORAGE_INPUT: JSON.stringify({ organizationId, connectionId }),
    },
    stdio: ["ignore", "pipe", "inherit"],
    encoding: "utf8",
  });
  // SAFETY: The controlled subprocess above selects these exact columns from the owned schema.
  return JSON.parse(output) as {
    connection?: StoredConnection;
    grants: StoredGrant[];
    states: StoredState[];
  };
}
