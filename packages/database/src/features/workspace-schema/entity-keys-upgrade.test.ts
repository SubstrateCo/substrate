import { workspaceSchemaName } from "../../core/objects/storage/names";
import { withMigrationUpgrade } from "../../testing/database/migration-upgrade";
import { rejection } from "../../testing/rejection";
import { expect, test } from "bun:test";

test("0104 activates one existing binding at a time, including pre-provisioning organizations", async () => {
  await withMigrationUpgrade(async (sql, upgrade) => {
    const legacy = workspaceSchemaName({ organizationId: "legacy" });
    const bound = workspaceSchemaName({ organizationId: "bound" });
    const project = crypto.randomUUID();
    const task = crypto.randomUUID();
    const contact = crypto.randomUUID();
    await upgrade(
      {
        after: "0100_remove_tables",
        async run() {
          await sql`INSERT INTO organization (id, name, slug) VALUES ('legacy','Legacy','legacy')`;
          await sql`INSERT INTO entities (organization_id, entity_id, entity_type, access_entity_id)
            VALUES ('legacy', ${contact}, 'contact', ${contact})`;
        },
      },
      {
        after: "0103_field_availability",
        async run() {
          await sql`INSERT INTO organization (id, name, slug) VALUES ('bound','Bound','bound')`;
          await sql`INSERT INTO entities (organization_id, entity_id, entity_type, access_entity_id)
            VALUES ('bound', ${project}, 'project', ${project}), ('bound', ${task}, 'task', ${project})`;
          await sql`INSERT INTO ${sql(bound)}.projects (organization_id, entity_id) VALUES ('bound', ${project})`;
          await sql`INSERT INTO ${sql(bound)}.tasks (organization_id, entity_id, project_entity_id)
            VALUES ('bound', ${task}, ${project})`;
        },
      },
    );
    const incoming = () => sql`SELECT FROM pg_constraint
      WHERE confrelid = 'public.entities'::regclass AND connamespace = ${bound}::regnamespace`;
    expect(await incoming()).toHaveLength(3);
    const id = crypto.randomUUID();
    expect(
      await rejection(sql`INSERT INTO entities (organization_id, entity_id, entity_type, access_entity_id)
      VALUES ('bound', ${id}, 'project', ${id})`),
    ).toMatchObject({ code: "P0001" });
    await sql`SELECT public.provision_workspace_tables('bound', ${bound})`;
    expect(await incoming()).toHaveLength(0);
    expect(
      await sql`SELECT FROM ${sql(bound)}.entity_keys WHERE access_entity_id = ${project}`,
    ).toHaveLength(2);
    expect(
      await sql`SELECT FROM public.workspace_schemas WHERE organization_id = 'legacy'`,
    ).toHaveLength(0);
    await sql`SELECT public.provision_workspace_tables('legacy', ${legacy})`;
    expect(
      await sql`SELECT FROM ${sql(legacy)}.entity_keys WHERE entity_id = ${contact}`,
    ).toHaveLength(1);
    await sql`DELETE FROM entities WHERE organization_id = 'bound'`;
    expect(await sql`SELECT FROM ${sql(bound)}.tasks`).toHaveLength(0);
    expect(await sql`SELECT FROM ${sql(bound)}.projects`).toHaveLength(0);
  }, "0104_workspace_entity_keys");
}, 180_000);
