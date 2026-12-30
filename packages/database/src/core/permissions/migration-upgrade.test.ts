import { withMigrationUpgrade } from "../../testing/database/migration-upgrade";
import { rejection } from "../../testing/rejection";
import { expect, test } from "bun:test";

test("the runtime can change general access without gaining unrestricted entity updates", async () => {
  await withMigrationUpgrade(async (sql, upgrade) => {
    const role = sql(`sharing_runtime_${crypto.randomUUID().replaceAll("-", "")}`);
    await sql`CREATE ROLE ${role} NOLOGIN`;
    try {
      await upgrade(
        { after: "0114_tables_entity_types", run: async () => {} },
        {
          after: "0124_workspace_labels",
          async run() {
            await sql`GRANT EXECUTE ON FUNCTION public.workspace_runtime_role() TO ${role}`;
          },
        },
      );
      await sql.begin(async (tx) => {
        await tx`SET LOCAL ROLE ${role}`;
        await tx`UPDATE public.entities SET workspace_level = 'view' WHERE false`;
        const [privilege] = await tx`SELECT has_column_privilege(current_user, 'public.entities',
          'organization_id', 'UPDATE') AS allowed`;
        expect(privilege?.allowed).toBe(false);
      });
    } finally {
      await sql`DROP OWNED BY ${role}`;
      await sql`DROP ROLE ${role}`;
    }
  });
}, 60_000);

test("resource permissions preserve workspace access and narrow only unsupported active comments", async () => {
  await withMigrationUpgrade(async (sql, upgrade) => {
    const org = "resource-permissions";
    const actor = crypto.randomUUID();
    const resources = [
      ["file", "comment", "view"],
      ["file", "edit", "edit"],
      ["file_folder", "comment", "view"],
      ["interface", "comment", "view"],
      ["project", "comment", "comment"],
      ["table", "comment", "comment"],
    ] as const;
    await upgrade(
      { after: "0114_tables_entity_types", run: async () => {} },
      {
        after: "0124_workspace_labels",
        async run() {
          await sql`INSERT INTO organization (id, name, slug) VALUES (${org}, ${org}, ${org})`;
          await sql`INSERT INTO "user" (id, name, email) VALUES (${org}, 'Owner', 'permissions@example.test')`;
          await sql`INSERT INTO entities (organization_id, entity_id, entity_type, access_entity_id)
            VALUES (${org}, ${actor}, 'actor', ${actor})`;
          await sql`INSERT INTO actors (organization_id, entity_id, type, user_id)
            VALUES (${org}, ${actor}, 'human', ${org})`;
          for (const [type, level] of resources) {
            const id = crypto.randomUUID();
            await sql`INSERT INTO entities (organization_id, entity_id, entity_type, access_entity_id, workspace_level, title)
              VALUES (${org}, ${id}, ${type}, ${id}, ${type === "project" ? "edit" : null}, ${`${type}-${level}`})`;
            await sql`INSERT INTO entity_grants (organization_id, entity_id, actor_entity_id, level)
              VALUES (${org}, ${id}, ${actor}, ${level})`;
            await sql`INSERT INTO access_requests (organization_id, resource_entity_id, requester_actor_entity_id, level, reason, status)
              VALUES (${org}, ${id}, ${actor}, ${level}, 'New', 'pending'),
                     (${org}, ${id}, ${actor}, 'comment', 'Past', 'denied')`;
          }
        },
      },
    );
    const rows = await sql`SELECT e.title, e.workspace_level, g.level AS grant_level,
        pending.level AS requested, past.level AS denied
      FROM entities e JOIN entity_grants g USING (organization_id, entity_id)
      JOIN access_requests pending ON pending.resource_entity_id = e.entity_id AND pending.status = 'pending'
      JOIN access_requests past ON past.resource_entity_id = e.entity_id AND past.status = 'denied'
      ORDER BY e.title COLLATE "C"`;
    expect([...rows]).toEqual(
      resources.map(([type, level, expected]) => ({
        title: `${type}-${level}`,
        workspace_level: type === "project" ? "edit" : null,
        grant_level: expected,
        requested: expected,
        denied: "comment",
      })),
    );

    for (const level of ["view", "edit"]) {
      const updated = await sql`UPDATE entities SET workspace_level = ${level}
        WHERE entity_type <> 'actor' RETURNING entity_id`;
      expect(updated).toHaveLength(resources.length);
    }
    const child = crypto.randomUUID();
    await sql`INSERT INTO entities (organization_id, entity_id, entity_type, access_entity_id)
      SELECT organization_id, ${child}, 'file', entity_id FROM entities WHERE entity_type = 'file_folder'`;
    for (const change of [
      sql`UPDATE entities SET workspace_level = 'view' WHERE entity_id = ${child}`,
      sql`UPDATE entities SET workspace_level = 'edit' WHERE entity_id = ${actor}`,
      sql`UPDATE entities SET workspace_level = 'comment' WHERE entity_type = 'table'`,
      sql`UPDATE entities SET workspace_level = 'owner' WHERE entity_type = 'interface'`,
    ]) {
      expect(await rejection(change)).toMatchObject({
        code: "23514",
        constraint_name: "entities_project_workspace_level",
      });
    }
  });
}, 60_000);
