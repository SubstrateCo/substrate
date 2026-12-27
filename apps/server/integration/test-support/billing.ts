import { integrationDatabaseURL } from "./database";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/**
 * Writes an organization's billing state that no API sets: a lock or a complimentary grant. The
 * database client needs Bun, and Playwright workers run on Node, so a Bun process does the write.
 * Call it before the workspace's first API request: servers cache a resolved workspace for 30 s.
 */
export function setOrganizationBilling(organizationId: string, state: "locked" | "complimentary") {
  const values =
    state === "locked"
      ? { trialEndsAt: new Date(Date.now() - 60_000).toISOString() }
      : { complimentary: true, complimentaryNote: "Integration test" };
  const script = `
    import { createDatabase } from "@substrate/database/trusted";
    import { organizationBilling } from "@substrate/database/schema";
    import { eq } from "drizzle-orm";
    const { organizationId, values } = JSON.parse(process.env.BILLING_INPUT);
    if (values.trialEndsAt) values.trialEndsAt = new Date(values.trialEndsAt);
    const { db, close } = createDatabase({
      connectionString: process.env.INTEGRATION_DATABASE_URL,
      maxConnections: 1,
    });
    try {
      const rows = await db
        .update(organizationBilling)
        .set(values)
        .where(eq(organizationBilling.organizationId, organizationId))
        .returning();
      if (rows.length !== 1) throw new Error("The organization has no billing row.");
    } finally {
      await close();
    }
  `;
  execFileSync("bun", ["-e", script], {
    cwd: fileURLToPath(new URL("../..", import.meta.url)),
    env: {
      ...process.env,
      INTEGRATION_DATABASE_URL: integrationDatabaseURL(),
      BILLING_INPUT: JSON.stringify({ organizationId, values }),
    },
    stdio: ["ignore", "inherit", "inherit"],
  });
}
