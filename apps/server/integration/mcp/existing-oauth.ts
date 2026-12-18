import type { CreateManagedConnection } from "@substrate/contracts/mcp-connections";

import { createConnection } from "./managed-support";
import type { APIRequestContext } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// New custom OAuth registrations are forbidden. Seed an existing registration so the
// HTTP tests still exercise real grants, membership, replay, refresh, and disconnect.
export async function existingOAuthConnection(
  request: APIRequestContext,
  organizationId: string,
  input: Partial<CreateManagedConnection> & {
    oauth: NonNullable<CreateManagedConnection["oauth"]>;
  },
) {
  const connection = await createConnection(request, {
    ...input,
    auth: "bearer",
    oauth: undefined,
  });
  execFileSync(
    "bun",
    [
      "-e",
      `
    import { createDatabase } from "@substrate/database/trusted";
    import { managedMcpConnections } from "@substrate/database/schema";
    import { and, eq } from "drizzle-orm";
    const input = JSON.parse(process.env.EXISTING_OAUTH_INPUT);
    const { db, close } = createDatabase({
      connectionString: process.env.INTEGRATION_DATABASE_URL, maxConnections: 1,
    });
    try {
      await db.update(managedMcpConnections).set({ auth: "oauth", oauth: input.oauth }).where(and(
        eq(managedMcpConnections.organizationId, input.organizationId),
        eq(managedMcpConnections.id, input.connectionId),
      ));
    } finally { await close(); }
  `,
    ],
    {
      cwd: fileURLToPath(new URL("../..", import.meta.url)),
      env: {
        ...process.env,
        EXISTING_OAUTH_INPUT: JSON.stringify({
          organizationId,
          connectionId: connection.id,
          oauth: input.oauth,
        }),
      },
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  return connection;
}
