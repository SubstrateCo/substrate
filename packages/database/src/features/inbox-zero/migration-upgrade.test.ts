import { withMigrationUpgrade } from "../../testing/database/migration-upgrade";
import { rejection } from "../../testing/rejection";
import { sharedColumns, sharedTables } from "../workspace-schema/runtime-access";
import { expect, test } from "bun:test";

test("Inbox Zero migration grants only the runtime permissions used by configuration", async () => {
  await withMigrationUpgrade(async (sql, upgrade) => {
    const role = sql(`inbox_runtime_${crypto.randomUUID().replaceAll("-", "")}`);
    let created = false;
    try {
      await upgrade(
        { after: "0114_tables_entity_types", run: async () => {} },
        {
          after: "0121_inbox_zero_sources",
          async run() {
            await sql`CREATE ROLE ${role} NOLOGIN`;
            created = true;
            await sql`GRANT EXECUTE ON FUNCTION public.workspace_runtime_role() TO ${role}`;
            await sql.begin(async (tx) => {
              await tx`SET LOCAL ROLE ${role}`;
              expect(
                await rejection(
                  tx.savepoint(() => tx`SELECT revision FROM inbox_zero_configs LIMIT 0`),
                ),
              ).toMatchObject({ code: "42501" });
            });
          },
        },
      );
      await sql.begin(async (tx) => {
        await tx`SET LOCAL ROLE ${role}`;
        expect([...(await tx`SELECT * FROM inbox_zero_configs LIMIT 0`)]).toEqual([]);
        expect([...(await tx`SELECT * FROM inbox_zero_sources LIMIT 0`)]).toEqual([]);
        for (const [operations, tables] of Object.entries(sharedTables)) {
          for (const table of tables.filter((name) => name.startsWith("inbox_zero_"))) {
            for (const operation of operations.split(", ")) {
              expect([
                ...(await tx`SELECT has_table_privilege(current_user, ${`public.${table}`}, ${operation}) AS allowed`),
              ]).toEqual([{ allowed: true }]);
            }
          }
        }
        for (const [table, operation, columns] of sharedColumns) {
          if (!table.startsWith("inbox_zero_")) continue;
          for (const column of columns) {
            expect([
              ...(await tx`SELECT has_column_privilege(current_user, ${`public.${table}`}, ${column}, ${operation}) AS allowed`),
            ]).toEqual([{ allowed: true }]);
          }
        }
        expect([
          ...(await tx`SELECT
            has_table_privilege(current_user, 'public.inbox_zero_configs', 'INSERT') AS insert_config,
            has_column_privilege(current_user, 'public.inbox_zero_configs', 'revision', 'UPDATE') AS update_revision,
            has_column_privilege(current_user, 'public.inbox_zero_configs', 'default_view', 'UPDATE') AS update_default_view,
            has_column_privilege(current_user, 'public.inbox_zero_configs', 'actor_entity_id', 'UPDATE') AS update_owner,
            has_column_privilege(current_user, 'public.inbox_zero_configs', 'organization_id', 'UPDATE') AS update_organization,
            has_table_privilege(current_user, 'public.inbox_zero_configs', 'DELETE,TRUNCATE,REFERENCES,TRIGGER') AS manage_config,
            has_table_privilege(current_user, 'public.inbox_zero_sources', 'INSERT') AS insert_source,
            has_table_privilege(current_user, 'public.inbox_zero_sources', 'DELETE') AS delete_source,
            has_table_privilege(current_user, 'public.inbox_zero_sources', 'UPDATE,TRUNCATE,REFERENCES,TRIGGER') AS manage_sources`),
        ]).toEqual([
          {
            insert_config: true,
            update_revision: true,
            update_default_view: true,
            update_owner: false,
            update_organization: false,
            manage_config: false,
            insert_source: true,
            delete_source: true,
            manage_sources: false,
          },
        ]);
      });
    } finally {
      if (created) {
        await sql`DROP OWNED BY ${role}`;
        await sql`DROP ROLE ${role}`;
      }
    }
  });
}, 60_000);
