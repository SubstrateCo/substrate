import { fieldColumnName, workspaceSchemaName } from "../../core/objects/storage/names";
import { withMigrationUpgrade } from "../../testing/database/migration-upgrade";
import { rejection } from "../../testing/rejection";
import { expect, test } from "bun:test";

test("0107 restricts provisioning, typed fields and cleanup to the bound workspace", async () => {
  await withMigrationUpgrade(async (sql, upgrade) => {
    await upgrade({
      after: "0106_project_audience",
      async run() {
        await sql`INSERT INTO organization (id,name,slug) VALUES ('older','Old','old')`;
      },
    });
    const role = sql(`ws_test_${crypto.randomUUID().replaceAll("-", "")}`);
    const org = `org'";会社`;
    const ns = workspaceSchemaName({ organizationId: org });
    const older = workspaceSchemaName({ organizationId: "older" });
    const id = crypto.randomUUID();
    const tags = crypto.randomUUID();
    const ref = crypto.randomUUID();
    const column = fieldColumnName(tags);
    const rollback = new Error("discard temporary role and grants");
    const error = await rejection(
      sql.begin(async (tx) => {
        await tx`CREATE ROLE ${role} NOLOGIN`;
        await tx`GRANT SELECT, INSERT, DELETE ON public.organization, public.entities TO ${role}`;
        await tx`GRANT SELECT, INSERT ON public.object_extension_schemas TO ${role}`;
        await tx`GRANT SELECT, INSERT, UPDATE (definition) ON public.object_extension_fields TO ${role}`;
        await tx`GRANT SELECT ON public.workspace_schemas TO ${role}`;
        const create = () =>
          tx`INSERT INTO public.organization (id,name,slug) VALUES (${org},'New','new')`;
        await tx`SET LOCAL ROLE ${role}`;
        expect(await rejection(tx.savepoint(create))).toMatchObject({ code: "42501" });
        await tx`RESET ROLE`;
        await tx`GRANT EXECUTE ON FUNCTION public.workspace_runtime_role() TO ${role}`;
        expect(
          await rejection(
            tx.savepoint(async (sp) => {
              const other = sql(`ws_other_${crypto.randomUUID().replaceAll("-", "")}`);
              await sp`CREATE ROLE ${other} NOLOGIN`;
              await sp`GRANT EXECUTE ON FUNCTION public.workspace_runtime_role() TO ${other}`;
              await sp`SELECT public.grant_workspace_runtime('older')`;
            }),
          ),
        ).toMatchObject({ code: "42501" });
        expect(
          await rejection(
            tx.savepoint(async (sp) => {
              await sp`GRANT UPDATE (schema_name) ON public.workspace_schemas TO ${role}`;
              await sp`SELECT public.grant_workspace_runtime('older')`;
            }),
          ),
        ).toMatchObject({ code: "42501" });
        expect(
          await rejection(
            tx.savepoint(async (sp) => {
              await sp`GRANT SELECT (entity_id) ON ${sql(older)}.entity_keys TO ${role}`;
              await sp`SELECT public.grant_workspace_runtime('older')`;
            }),
          ),
        ).toMatchObject({ code: "42501" });
        await tx`SELECT public.grant_workspace_runtime('older')`;
        await tx`SET LOCAL ROLE ${role}`;
        await tx`SET LOCAL search_path = pg_temp, public`;
        await create();
        await tx`SELECT FROM ${sql(older)}.contacts LIMIT 0`;
        await tx`INSERT INTO public.entities (organization_id,entity_id,entity_type,access_entity_id)
        VALUES (${org},${id},'project',${id})`;
        await tx`INSERT INTO ${sql(ns)}.projects (organization_id,entity_id) VALUES (${org},${id})`;
        for (const denied of [
          () => tx`SELECT FROM ${sql(ns)}.entity_keys`,
          () => tx`DELETE FROM ${sql(ns)}.entity_keys`,
          () => tx`DELETE FROM public.workspace_schemas WHERE organization_id = ${org}`,
          () => tx`SELECT public.grant_workspace_runtime('older')`,
          () => tx`SELECT public.provision_workspace_contacts('older',${older})`,
          () => tx`ALTER TABLE ${sql(ns)}.projects DROP COLUMN description`,
          () => tx`CREATE TABLE ${sql(ns)}.extra (id int)`,
        ]) {
          expect(await rejection(tx.savepoint(denied))).toMatchObject({ code: "42501" });
        }
        await tx`INSERT INTO public.object_extension_schemas (organization_id,object_key) VALUES (${org},'project')`;
        const insert = (field: string, type: string) =>
          tx`INSERT INTO public.object_extension_fields (organization_id,object_key,field_id,owner,definition)
          VALUES (${org},'project',${field},'workspace',${tx.json({ id: field, type })})`;
        expect(await rejection(tx.savepoint(() => insert(tags, "unknown")))).toMatchObject({
          code: "23514",
        });
        const canceled = new Error("cancel field publication");
        expect(
          await rejection(
            tx.savepoint(async (sp) => {
              await insert(tags, "multi_select");
              await sp`SELECT ${sql(column)} FROM ${sql(ns)}.projects LIMIT 0`;
              throw canceled;
            }),
          ),
        ).toBe(canceled);
        expect(
          await tx`SELECT FROM public.object_extension_fields WHERE field_id = ${tags}`,
        ).toHaveLength(0);
        const score = crypto.randomUUID();
        await tx`INSERT INTO public.object_extension_fields (organization_id,object_key,field_id,owner,definition)
        VALUES (${org},'project',${tags},'workspace',${tx.json({ id: tags, type: "multi_select" })}),
          (${org},'project',${score},'workspace',${tx.json({ id: score, type: "number" })}),
          (${org},'project',${ref},'workspace',${tx.json({ id: ref, type: "record" })})`;
        const [types] = await tx`SELECT pg_typeof(${sql(fieldColumnName(score))})::text AS score,
          pg_typeof(${sql(column)})::text AS tags FROM ${sql(ns)}.projects`;
        expect(types).toEqual({ score: "double precision", tags: "text[]" });
        await tx`UPDATE ${sql(ns)}.projects SET ${sql(column)} = ARRAY['Ab','aB']::text[]`;
        await tx`UPDATE public.object_extension_fields SET definition = definition || '{"name":"New"}'::jsonb
        WHERE field_id = ${tags}`;
        expect(
          await rejection(
            tx.savepoint(
              () => tx`UPDATE public.object_extension_fields
        SET definition = definition || '{"type":"number"}'::jsonb WHERE field_id = ${tags}`,
            ),
          ),
        ).toMatchObject({ code: "23514" });
        const [row] = await tx`SELECT ${sql(column)} AS tags FROM ${sql(ns)}.projects`;
        expect(row?.tags).toEqual(["Ab", "aB"]);
        expect(
          await tx`SELECT FROM pg_attribute WHERE attrelid = ${`${older}.projects`}::regclass
        AND attname = ${column} OR attrelid = ${`${ns}.projects`}::regclass AND attname = ${fieldColumnName(ref)}`,
        ).toHaveLength(0);
        await tx`DELETE FROM public.entities WHERE organization_id = ${org}`;
        expect(await tx`SELECT FROM ${sql(ns)}.projects`).toHaveLength(0);
        await tx`RESET ROLE`;
        await tx`CREATE VIEW public.purge_dependency AS SELECT entity_id FROM ${sql(ns)}.projects`;
        await tx`SET LOCAL ROLE ${role}`;
        expect(
          await rejection(
            tx.savepoint(() => tx`DELETE FROM public.organization WHERE id = ${org}`),
          ),
        ).toMatchObject({ code: "2BP01" });
        expect(
          await tx`SELECT FROM public.workspace_schemas WHERE organization_id = ${org}`,
        ).toHaveLength(1);
        await tx`SELECT FROM ${sql(ns)}.contacts LIMIT 0`;
        await tx`RESET ROLE`;
        await tx`DROP VIEW public.purge_dependency`;
        await tx`SET LOCAL ROLE ${role}`;
        await tx`DELETE FROM public.organization WHERE id = ${org}`;
        expect(await tx`SELECT FROM pg_namespace WHERE nspname = ${ns}`).toHaveLength(0);
        await tx`SELECT FROM ${sql(older)}.projects LIMIT 0`;
        throw rollback;
      }),
    );
    expect(error).toBe(rollback);
  }, "0107_workspace_runtime_privileges");
}, 180_000);
