import { migrateDatabase } from "../../migrations";
import { withMigrationUpgrade } from "../../testing/database/migration-upgrade";
import { rejection } from "../../testing/rejection";
import { expect, test } from "bun:test";

test("workspace labels preserve public and local assignments and retry after an invalid reference", async () => {
  await withMigrationUpgrade(async (sql, upgrade, db) => {
    const role = sql(`label_runtime_${crypto.randomUUID().replaceAll("-", "")}`);
    const name = "😀".repeat(38) + "Test";
    const reserved = "😀".repeat(38) + " (2)";
    const colors = ["#aaBBcc", "#111111", "#222222", "#333333"];
    const ids = colors.map(() => crypto.randomUUID());
    const tasks = ids.map(() => crypto.randomUUID());
    const unused = { id: crypto.randomUUID(), name: "Unused", color: "#123456" };
    async function workspace(org: string) {
      await sql`INSERT INTO organization (id, name, slug) VALUES (${org}, ${org}, ${org})`;
      const [row] =
        await sql`SELECT schema_name FROM workspace_schemas WHERE organization_id = ${org}`;
      return String(row!.schema_name);
    }
    await sql`CREATE ROLE ${role} NOLOGIN`;
    try {
      await upgrade(
        { after: "0114_tables_entity_types", run: async () => {} },
        {
          after: "0123_romantic_chat",
          async run() {
            await sql`GRANT EXECUTE ON FUNCTION public.workspace_runtime_role() TO ${role}`;
            const local = await workspace("local");
            const other = await workspace("other");
            for (const [i, ns] of [local, "public", local, other].entries()) {
              const org = i === 3 ? "other" : "local";
              const project = `00000000-0000-4000-8000-00000000000${i}`;
              const task = tasks[i]!;
              const label = {
                id: ids[i]!,
                name: [name, name.toLowerCase(), reserved, name][i]!,
                color: colors[i]!,
              };
              await sql`INSERT INTO entities (organization_id, entity_id, entity_type, access_entity_id)
                VALUES (${org}, ${project}, 'project', ${project}), (${org}, ${task}, 'task', ${project})`;
              await sql`INSERT INTO ${sql(ns)}.projects (organization_id, entity_id, task_labels)
                VALUES (${org}, ${project}, ${sql.json(i === 0 ? [label, unused] : [label])})`;
              await sql`INSERT INTO ${sql(ns)}.tasks (organization_id, entity_id, project_entity_id, label_ids)
                VALUES (${org}, ${task}, ${project}, ARRAY[${label.id}]::uuid[])`;
            }
            await sql`UPDATE public.tasks SET label_ids = ARRAY[${ids[3]!}]::uuid[]`;
            expect((await rejection(migrateDatabase(db))).cause).toMatchObject({
              code: "23503",
              constraint_name: "entity_labels_label_fk",
            });
            expect((await sql`SELECT label_ids FROM public.tasks`)[0]!.label_ids).toEqual([ids[3]]);
            await sql`UPDATE public.tasks SET label_ids = ARRAY[${ids[1]!}]::uuid[]`;
          },
        },
      );
      const rows =
        await sql`SELECT e.entity_id, e.access_entity_id, e.title, l.color, a.entity_id AS task
        FROM labels l JOIN entities e USING (organization_id, entity_id)
        JOIN entity_labels a ON a.label_entity_id = l.entity_id`;
      expect(rows).toHaveLength(4);
      for (const [i, id] of ids.entries()) {
        expect(rows.find((row) => row.entity_id === id)).toEqual({
          entity_id: id,
          access_entity_id: id,
          title: [name, "😀".repeat(38) + " (3)", reserved, name][i],
          color: colors[i],
          task: tasks[i],
        });
      }
      expect([
        ...(await sql`SELECT title AS name, color FROM labels JOIN entities USING (entity_id)
          WHERE entity_id = ${unused.id}`),
      ]).toEqual([{ name: unused.name, color: unused.color }]);
      const fresh = await workspace("new");
      expect(await sql`SELECT FROM ${sql(fresh)}.tasks`).toHaveLength(0);
      expect(
        await sql`SELECT FROM information_schema.columns
        WHERE (table_schema = 'public' OR table_schema IN (SELECT schema_name FROM workspace_schemas))
          AND (table_name, column_name) IN (('projects', 'task_labels'), ('tasks', 'label_ids'))`,
      ).toHaveLength(0);
      await sql.begin(async (tx) => {
        await tx`SET LOCAL ROLE ${role}`;
        await tx`UPDATE labels SET color = '#abcdef' WHERE entity_id = ${ids[0]!}`;
        await tx`DELETE FROM entity_labels WHERE label_entity_id = ${ids[0]!}`;
        await tx`INSERT INTO entity_labels VALUES ('local', ${tasks[0]!}, ${ids[0]!})`;
        expect((await tx`SELECT color FROM labels WHERE entity_id = ${ids[0]!}`)[0]!.color).toBe(
          "#abcdef",
        );
        expect(
          (
            await tx`SELECT has_column_privilege(current_user, 'labels', 'organization_id', 'UPDATE') AS allowed`
          )[0]!.allowed,
        ).toBe(false);
      });
      await sql`UPDATE entities SET archived_at = now() WHERE entity_id = ${ids[0]!}`;
      const rename = () =>
        sql`UPDATE entities SET title = ${name.toUpperCase()} WHERE entity_id = ${ids[1]!}`;
      expect(await rejection(rename())).toMatchObject({
        constraint_name: "entities_label_title_unique",
      });
      await sql`UPDATE entities SET deleted_at = now() WHERE entity_id = ${ids[0]!}`;
      await rename();
      await sql`DELETE FROM entities WHERE entity_id = ${ids[0]!}`;
      expect(await sql`SELECT FROM entity_labels WHERE entity_id = ${tasks[0]!}`).toHaveLength(0);
    } finally {
      await sql`DROP OWNED BY ${role}`;
      await sql`DROP ROLE ${role}`;
    }
  });
}, 120_000);
