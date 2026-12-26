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
