import { withMigrationUpgrade } from "../../testing/database/migration-upgrade";
import { expect, test } from "bun:test";

test("device tables grant the designated runtime only the operations its repositories use", async () => {
  await withMigrationUpgrade(async (sql, upgrade) => {
    const name = `device_runtime_${crypto.randomUUID().replaceAll("-", "")}`;
    const role = sql(name);
    try {
      await upgrade({
        after: "0118_interface_runtime_privileges",
        run: async () => {
          await sql`CREATE ROLE ${role} NOLOGIN`;
          await sql`GRANT EXECUTE ON FUNCTION public.workspace_runtime_role() TO ${role}`;
        },
      });
      await sql.begin(async (tx) => {
        await tx`SET LOCAL ROLE ${role}`;
        expect([
          ...(await tx`SELECT
          has_table_privilege(current_user, 'public.device_pairing_requests', 'SELECT,INSERT,UPDATE') AS pairing,
          has_table_privilege(current_user, 'public.device_credentials', 'SELECT,INSERT,UPDATE') AS credential,
          has_table_privilege(current_user, 'public.device_organization_grants', 'SELECT,INSERT,DELETE') AS grants,
          has_table_privilege(current_user, 'public.device_pairing_requests', 'DELETE,TRUNCATE,REFERENCES,TRIGGER') AS pairing_admin,
          has_table_privilege(current_user, 'public.device_credentials', 'DELETE,TRUNCATE,REFERENCES,TRIGGER') AS credential_admin,
          has_table_privilege(current_user, 'public.device_organization_grants', 'UPDATE,TRUNCATE,REFERENCES,TRIGGER') AS grant_admin`),
        ]).toEqual([
          {
            pairing: true,
            credential: true,
            grants: true,
            pairing_admin: false,
            credential_admin: false,
            grant_admin: false,
          },
        ]);
      });
    } finally {
      const [existing] = await sql`SELECT 1 FROM pg_roles WHERE rolname = ${name}`;
      if (existing) {
        await sql`DROP OWNED BY ${role}`;
        await sql`DROP ROLE ${role}`;
      }
    }
  });
}, 60000);
