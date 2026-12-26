import { createDatabase } from "@substrate/database/trusted";

import { createOrganizationPurgeService } from "../src/v1/organizations/purge-service";
import { mock } from "bun:test";
import { sql } from "drizzle-orm";

// Fixture writes use the owner. Give the real purge service its own restricted pool.
const url = new URL(process.env.DATABASE_URL ?? "");
if (process.env.NODE_ENV !== "test" || !url.pathname.endsWith("_e2e_test"))
  throw new Error("Expected a disposable API test database.");
const owner = createDatabase({ connectionString: url.href, maxConnections: 1 });
try {
  const [row] = await owner.db.execute<{ role: string | null }>(
    sql`SELECT public.workspace_runtime_role() AS role`,
  );
  if (!row?.role) throw new Error("Missing purge role.");
  url.searchParams.set("role", row.role);
} finally {
  await owner.close();
}
const { db } = createDatabase({ connectionString: url.href, maxConnections: 2 });
const create = createOrganizationPurgeService;
await mock.module("../src/v1/organizations/purge-service", () => ({
  createOrganizationPurgeService: (deps: Parameters<typeof create>[0]) => create({ ...deps, db }),
}));
