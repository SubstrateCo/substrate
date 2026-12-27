import { withMigrationUpgrade } from "../../testing/database/migration-upgrade";
import { rejection } from "../../testing/rejection";
import { expect, test } from "bun:test";

test("Interfaces upgrades an existing 0116 database in one migration without changing other records", async () => {
  await withMigrationUpgrade(async (sql, upgrade) => {
    const org = "interfaces-upgrade";
    const actor = crypto.randomUUID();
    const project = crypto.randomUUID();
    const id = crypto.randomUUID();
    await upgrade({
      after: "0116_table_semantics",
      run: async () => {
        await sql`INSERT INTO organization (id, name, slug) VALUES (${org}, ${org}, ${org})`;
        await sql`INSERT INTO "user" (id, name, email) VALUES (${org}, 'Owner', 'interfaces-upgrade@example.test')`;
        await sql`INSERT INTO entities (organization_id, entity_id, entity_type, access_entity_id, title)
        VALUES (${org}, ${actor}, 'actor', ${actor}, 'Owner'), (${org}, ${project}, 'project', ${project}, 'Keep project')`;
        await sql`INSERT INTO actors (organization_id, entity_id, type, user_id) VALUES (${org}, ${actor}, 'human', ${org})`;
        expect([...(await sql`SELECT to_regclass('public.interfaces') AS table`)]).toEqual([
          { table: null },
        ]);
      },
    });
    await sql`INSERT INTO entities (organization_id, entity_id, entity_type, access_entity_id, title)
      VALUES (${org}, ${id}, 'interface', ${id}, 'Overview')`;
    await sql`INSERT INTO interfaces (organization_id, entity_id) VALUES (${org}, ${id})`;
    await sql`INSERT INTO interface_versions (organization_id, interface_entity_id, version, definition, actor_entity_id)
      VALUES (${org}, ${id}, 1, '{"sources":[],"root":{"type":"Text","props":{"text":"Hi"},"children":[]}}', ${actor})`;
    expect([
      ...(await sql`SELECT entity_type::text AS type FROM interfaces WHERE entity_id = ${id}`),
    ]).toEqual([{ type: "interface" }]);
    expect([...(await sql`SELECT title FROM entities WHERE entity_id = ${project}`)]).toEqual([
      { title: "Keep project" },
    ]);
    expect(
      await rejection(
        sql`INSERT INTO interfaces (organization_id, entity_id) VALUES (${org}, ${project})`,
      ),
    ).toMatchObject({ code: "23503" });
    expect(
      await rejection(
        sql`UPDATE interfaces SET organization_id = 'another-org' WHERE entity_id = ${id}`,
      ),
    ).toMatchObject({ code: "23503" });
    expect(
      await rejection(sql`INSERT INTO interface_versions (organization_id, interface_entity_id, version, definition, actor_entity_id)
      VALUES (${org}, ${id}, 2, '{}', ${project})`),
    ).toMatchObject({ code: "23503" });
    await sql`DELETE FROM entities WHERE entity_id = ${id}`;
    expect([...(await sql`SELECT 1 FROM interface_versions`)]).toEqual([]);
    expect([...(await sql`SELECT title FROM entities WHERE entity_id = ${project}`)]).toEqual([
      { title: "Keep project" },
    ]);
  });
}, 60_000);

for (const repaired of [false, true]) {
  test(`Interfaces runtime grants preserve least privilege${repaired ? " after a production repair" : ""}`, async () => {
    await withMigrationUpgrade(async (sql, upgrade) => {
      const name = `interfaces_runtime_${crypto.randomUUID().replaceAll("-", "")}`;
      const role = sql(name);
      await sql`CREATE ROLE ${role} NOLOGIN`;
      try {
        await upgrade(
          { after: "0114_tables_entity_types", run: async () => {} },
          {
            after: "0117_interfaces",
            async run() {
              await sql`GRANT EXECUTE ON FUNCTION public.workspace_runtime_role() TO ${role}`;
              if (repaired) {
                await sql`GRANT SELECT, INSERT ON public.interfaces, public.interface_versions TO ${role}`;
                await sql`GRANT UPDATE (description, current_version) ON public.interfaces TO ${role}`;
              } else {
                expect(
                  await rejection(
                    sql.begin(async (tx) => {
                      await tx`SET LOCAL ROLE ${role}`;
                      await tx`SELECT entity_id FROM interfaces LIMIT 0`;
                    }),
                  ),
                ).toMatchObject({ code: "42501" });
              }
            },
          },
        );
        await sql.begin(async (tx) => {
          await tx`SET LOCAL ROLE ${role}`;
          expect([...(await tx`SELECT entity_id FROM interfaces LIMIT 0`)]).toEqual([]);
          expect([
            ...(await tx`SELECT interface_entity_id FROM interface_versions LIMIT 0`),
          ]).toEqual([]);
          expect([
            ...(await tx`SELECT
            has_table_privilege(current_user, 'public.interfaces', 'INSERT') AS insert_interface,
            has_table_privilege(current_user, 'public.interface_versions', 'INSERT') AS insert_version,
            has_column_privilege(current_user, 'public.interfaces', 'description', 'UPDATE') AS update_description,
            has_column_privilege(current_user, 'public.interfaces', 'current_version', 'UPDATE') AS update_version,
            has_column_privilege(current_user, 'public.interfaces', 'organization_id', 'UPDATE') AS update_organization,
            has_column_privilege(current_user, 'public.interfaces', 'entity_id', 'UPDATE') AS update_identity,
            has_table_privilege(current_user, 'public.interfaces', 'DELETE,TRUNCATE,REFERENCES,TRIGGER') AS manage_interface,
            has_table_privilege(current_user, 'public.interface_versions', 'UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS mutate_history`),
          ]).toEqual([
            {
              insert_interface: true,
              insert_version: true,
              update_description: true,
              update_version: true,
              update_organization: false,
              update_identity: false,
              manage_interface: false,
              mutate_history: false,
            },
          ]);
        });
      } finally {
<<<<<<< HEAD
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- The awaited migration callback sets this flag only after creating the role.
        if (created) {
          await sql`DROP OWNED BY ${role}`;
          await sql`DROP ROLE ${role}`;
        }
=======
        await sql`DROP OWNED BY ${role}`;
        await sql`DROP ROLE ${role}`;
>>>>>>> feat/agent-device-architecture
      }
    });
  }, 60_000);
}
