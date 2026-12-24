import { fieldColumnName, workspaceSchemaName } from "../../core/objects/storage/names";
import { RepositoryContext } from "../../core/repository-context";
import { testDatabase } from "../../testing/database/connection";
import { withMigrationUpgrade } from "../../testing/database/migration-upgrade";
import { rejection } from "../../testing/rejection";
import { grantRepository } from "../../testing/workspace-runtime";
import { assertWorkspaceRuntimeReady } from "./runtime-readiness";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";

test("0108 keeps lookup and record fields virtual under the designated 0107 role", async () => {
  const role = sql.identifier(`lookup_${crypto.randomUUID().replaceAll("-", "")}`);
  try {
    await withMigrationUpgrade(async (client, upgrade) => {
      const db = drizzle(client);
      const org = "lookup";
      const agentId = crypto.randomUUID();
      await upgrade({
        after: "0107_workspace_runtime_privileges",
        async run() {
          await db.execute(sql`CREATE ROLE ${role} NOLOGIN`);
          await grantRepository(db, role);
          await db.execute(sql`GRANT INSERT ON public.actors TO ${role}`);
          await db.execute(
            sql`GRANT EXECUTE ON FUNCTION public.workspace_runtime_role() TO ${role}`,
          );
          await db.execute(
            sql`INSERT INTO public.organization (id,name,slug) VALUES (${org},'Lookup','lookup')`,
          );
          await db.execute(sql`INSERT INTO public."user" (id,name,email)
            VALUES ('alice','Alice','alice@example.com')`);
          await db.execute(sql`INSERT INTO public.member (id,organization_id,user_id)
            VALUES ('alice-member',${org},'alice')`);
          await db.execute(sql`INSERT INTO public.user_agents
            (id,organization_id,user_id,name,instructions,harness,avatar_code)
            VALUES (${agentId},${org},'alice','Research','','claude','100000')`);
        },
      });
      await db.execute(sql`SET ROLE ${role}`);
      const ns = workspaceSchemaName({ organizationId: org });
      await db.execute(sql`INSERT INTO public.object_extension_schemas (organization_id,object_key)
        VALUES (${org},'task'),(${org},'contact')`);
      const ref = (type: string, multiple: boolean) => ({
        id: crypto.randomUUID(),
        name: type,
        type: "record",
        types: [type],
        multiple,
      });
      const one = ref("project", false);
      const many = ref("contact", true);
      const people = {
        ...ref("actor", true),
        reference: {
          target: { type: "entities", types: ["actor"] },
          inverse: "referenced_by_extension",
        },
      };
      const lookup = {
        id: crypto.randomUUID(),
        name: "Title",
        type: "lookup",
        referenceFieldId: one.id,
        targetFieldId: "title",
      };
      const scalar = { id: crypto.randomUUID(), name: "Score", type: "number" };
      const insert = (key: string, fields: { id: string }[]) =>
        db.execute(sql`
        INSERT INTO public.object_extension_fields (organization_id,object_key,field_id,owner,definition)
        SELECT ${org},${key},(f->>'id')::uuid,'workspace',f FROM jsonb_array_elements(${JSON.stringify(fields)}::jsonb) f
      `);
      await insert("task", [one, many, people]);
      await insert("task", [lookup, scalar]);
      const columns = await db.execute(sql`SELECT attname,format_type(atttypid,atttypmod) AS type
        FROM pg_attribute WHERE attrelid = ${`${ns}.tasks`}::regclass AND starts_with(attname,'f_')`);
      expect([...columns]).toEqual([
        { attname: fieldColumnName(scalar.id), type: "double precision" },
      ]);
      await assertWorkspaceRuntimeReady(db);
      const task = crypto.randomUUID();
      const project = crypto.randomUUID();
      const contact = crypto.randomUUID();
      const other = crypto.randomUUID();
      const human = crypto.randomUUID();
      const agent = crypto.randomUUID();
      await db.execute(sql`INSERT INTO public.entities (organization_id,entity_id,entity_type,access_entity_id)
        VALUES (${org},${project},'project',${project}),(${org},${task},'task',${project}),
          (${org},${contact},'contact',${contact}),(${org},${other},'contact',${other}),
          (${org},${human},'actor',${human}),(${org},${agent},'actor',${agent})`);
      await db.execute(sql`INSERT INTO public.actors (organization_id,entity_id,type,user_id,user_agent_id)
        VALUES (${org},${human},'human','alice',NULL),(${org},${agent},'agent',NULL,${agentId})`);
      const ctx = RepositoryContext.forRead(db, { organizationId: org, actorEntityId: human });
      expect((await ctx.requireActiveActor(human)).type).toBe("human");
      expect((await ctx.requireActiveActor(agent)).type).toBe("agent");
      await db.execute(sql`INSERT INTO public.object_extension_values (organization_id,object_key,entity_id)
        VALUES (${org},'task',${task})`);
      await db.execute(sql`INSERT INTO public.object_extension_references
        (organization_id,object_key,entity_id,field_id,referenced_entity_id,position) VALUES
        (${org},'task',${task},${one.id},${project},0),
        (${org},'task',${task},${many.id},${contact},0),
        (${org},'task',${task},${many.id},${other},1),
        (${org},'task',${task},${people.id},${human},0),
        (${org},'task',${task},${people.id},${agent},1)`);
      const links =
        await db.execute(sql`SELECT f.field_id, f.kind AS field_kind, r.kind AS reference_kind,
        r.referenced_entity_type, r.referenced_table_entity_id,
        array_agg(r.referenced_entity_id ORDER BY r.position) AS targets
        FROM public.object_extension_references r JOIN public.object_extension_fields f
          USING (organization_id, object_key, field_id)
        WHERE r.organization_id = ${org} AND r.entity_id = ${task}
        GROUP BY f.field_id, f.kind, r.kind, r.referenced_entity_type, r.referenced_table_entity_id`);
      expect(links).toHaveLength(3);
      for (const [field, targets] of [
        [people, [human, agent]],
        [one, [project]],
        [many, [contact, other]],
      ] as const)
        expect(links.find((row) => row.field_id === field.id)).toEqual({
          field_id: field.id,
          field_kind: "record",
          reference_kind: "record",
          referenced_entity_type: null,
          referenced_table_entity_id: null,
          targets,
        });
      expect(
        await rejection(
          db.execute(sql`INSERT INTO public.object_extension_references
        (organization_id,object_key,entity_id,field_id,referenced_entity_id,position)
        VALUES (${org},'task',${task},${lookup.id},${project},0)`),
        ),
      ).toMatchObject({ cause: { code: "23503", constraint_name: "obj_ext_refs_field_fk" } });
      const change = (id: string, patch: Record<string, string | boolean | readonly string[]>) =>
        db.execute(sql`UPDATE public.object_extension_fields
        SET definition = definition || ${JSON.stringify(patch)}::jsonb WHERE field_id = ${id} RETURNING definition->>'name' AS name`);
      expect([...(await change(lookup.id, { name: "Renamed" }))]).toEqual([{ name: "Renamed" }]);
      for (const [id, patch] of [
        [lookup.id, { referenceFieldId: many.id }],
        [lookup.id, { targetFieldId: "status" }],
        [lookup.id, { type: "text" }],
        [scalar.id, { type: "lookup" }],
        [one.id, { multiple: true }],
        [people.id, { types: ["project"] }],
      ] as const)
        expect(await rejection(change(id, patch))).toMatchObject({ cause: { code: "23514" } });
      for (const invalid of [
        { type: "actor" },
        { type: "unknown" },
        { referenceFieldId: "bad" },
        { targetFieldId: null },
      ]) {
        expect(
          await rejection(insert("contact", [scalar, { ...lookup, ...invalid }])),
        ).toMatchObject({ cause: { code: "23514" } });
      }
      expect(
        await db.execute(
          sql`SELECT FROM public.object_extension_fields WHERE object_key='contact'`,
        ),
      ).toHaveLength(0);
      expect(
        await db.execute(
          sql`SELECT FROM pg_attribute WHERE attrelid = ${`${ns}.contacts`}::regclass AND starts_with(attname,'f_')`,
        ),
      ).toHaveLength(0);
      await insert(
        "task",
        Array.from({ length: 45 }, () => ({ ...lookup, id: crypto.randomUUID() })),
      );
      for (const extra of [ref("company", false), { ...lookup, id: crypto.randomUUID() }])
        expect(await rejection(insert("task", [extra]))).toMatchObject({
          cause: { code: "23514" },
        });
      expect(
        await db.execute(sql`SELECT FROM public.object_extension_fields WHERE object_key='task'`),
      ).toHaveLength(50);
      expect(
        await rejection(
          db.execute(sql`ALTER TABLE ${sql.identifier(ns)}.tasks ADD COLUMN forbidden text`),
        ),
      ).toMatchObject({ cause: { code: "42501" } });
      const [privileges] = await db.execute(sql`SELECT
        has_function_privilege('public.add_workspace_fields()', 'EXECUTE') AS ddl,
        has_function_privilege('public.guard_workspace_field()', 'EXECUTE') AS guard`);
      expect(privileges).toEqual({ ddl: false, guard: false });
      await db.execute(sql`RESET ROLE`);
      await db.execute(
        sql`REVOKE EXECUTE ON FUNCTION public.workspace_runtime_role() FROM ${role}`,
      );
      await db.execute(sql`SET ROLE ${role}`);
      expect(await rejection(insert("contact", [lookup]))).toMatchObject({
        cause: { code: "42501" },
      });
    }, "0108_workspace_lookup_fields");
  } finally {
    await testDatabase.execute(sql`DROP ROLE IF EXISTS ${role}`);
  }
}, 180_000);
