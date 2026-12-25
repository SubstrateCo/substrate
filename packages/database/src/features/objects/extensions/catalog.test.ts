import { columnDefinition } from "@substrate/contracts/objects/fields";

import { fieldColumnName, workspaceSchemaName } from "../../../core/objects/storage/names";
import { RepositoryContext } from "../../../core/repository-context";
import { measureDatabaseWork } from "../../../measurement";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { grantRepository } from "../../../testing/workspace-runtime";
import { verifyWorkspaceRuntime } from "../../workspace-schema/runtime-readiness";
import { loadExtensionSchemas, provisionExtensionFields, readExtensionSchema } from "./catalog";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const f = setupDatabase();
const ctx = (organizationId = f.orgA, actorEntityId = f.alice) =>
  new RepositoryContext(f.db, { organizationId, actorEntityId, userId: "alice" });

test("restricted catalog creates and refreshes typed columns for all workspace roots", async () => {
  const role = sql.identifier(`catalog_${crypto.randomUUID()}`);
  const ns = workspaceSchemaName({ organizationId: f.orgA });
  const rollback = new Error("discard test role");
  const result = await rejection(
    f.db.transaction(async (tx) => {
      await tx.execute(sql`CREATE ROLE ${role} NOLOGIN`);
      await grantRepository(tx, role);
      await tx.execute(sql`GRANT EXECUTE ON FUNCTION public.workspace_runtime_role() TO ${role}`);
      await tx.execute(sql`SELECT public.grant_workspace_runtime(${f.orgA})`);
      await tx.execute(sql`SET LOCAL ROLE ${role}`);
      expect((await verifyWorkspaceRuntime(tx, f.orgA)).status).toBe("safe");
      const admin = new RepositoryContext(tx, ctx().scope);
      for (const [objectKey, table] of [
        ["project", "projects"],
        ["task", "tasks"],
        ["contact", "contacts"],
        ["company", "companies"],
        ["contact_interaction", "contact_interactions"],
      ] as const) {
        const field = columnDefinition.parse({
          id: crypto.randomUUID(),
          name: "Due",
          type: "date",
        });
        const input = { objectKey, owner: "workspace", expectedSchemaVersion: 0, fields: [field] };
        await provisionExtensionFields(admin, input);
        const updated = await provisionExtensionFields(admin, {
          ...input,
          expectedSchemaVersion: 1,
          fields: [{ ...field, name: "Updated" }],
        });
        expect(updated.revision).toBe(2);
        expect(updated.fields[0]?.definition.name).toBe("Updated");
        const columns =
          await tx.execute(sql`SELECT table_name, data_type FROM information_schema.columns
        WHERE table_schema = ${ns} AND column_name = ${fieldColumnName(field.id)}`);
        expect([...columns]).toEqual([{ table_name: table, data_type: "date" }]);
      }
      throw rollback;
    }),
  );
  expect(result).toBe(rollback);
});

test("renaming a field advances both catalog revisions in one guarded update", async () => {
  const field = columnDefinition.parse({ id: crypto.randomUUID(), name: "Cost", type: "number" });
  const input = { objectKey: "company", owner: "workspace" } as const;
  const initial = await provisionExtensionFields(ctx(), {
    ...input,
    fields: [field],
    expectedSchemaVersion: 0,
  });
  const recorded = recordQueries();
  const updated = await provisionExtensionFields(new RepositoryContext(recorded.db, ctx().scope), {
    ...input,
    expectedSchemaVersion: initial.revision,
    fields: [{ ...field, name: "Price" }],
  });
  expect(updated.revision).toBe(initial.revision + 1);
  expect(updated.writeRevision).toBe(initial.writeRevision + 1);
  expect(updated.fields[0]?.definition.name).toBe("Price");
  expect(
    recorded.queries.filter((query) => /^update "object_extension_schemas"/i.test(query)),
  ).toHaveLength(1);
  const stale = await rejection(
    provisionExtensionFields(ctx(), {
      ...input,
      expectedSchemaVersion: initial.revision,
      fields: [field],
    }),
  );
  expect(stale.message).toContain("The extension schema changed");
  expect(await readExtensionSchema(ctx(), "company")).toEqual(updated);
});

test("batched catalog keeps field order, organization and empty revisions in one statement", async () => {
  const fields = [
    "00000000-0000-4000-8000-000000000002",
    "00000000-0000-4000-8000-000000000001",
  ].map((id) => columnDefinition.parse({ id, name: id, type: "text" }));
  await provisionExtensionFields(ctx(), {
    objectKey: "company",
    owner: "workspace",
    expectedSchemaVersion: 0,
    fields,
  });
  await provisionExtensionFields(ctx(f.orgB, f.outsider), {
    objectKey: "company",
    owner: "foreign",
    expectedSchemaVersion: 0,
    fields: [{ ...fields[0]!, name: "Foreign field" }],
  });
  const measured = await measureDatabaseWork(() =>
    loadExtensionSchemas(ctx(), ["company", "task"]),
  );
  const company = measured.result.get("company")!;
  expect(company.fields.map(({ definition }) => definition.id)).toEqual(
    fields.map((field) => field.id).toSorted(),
  );
  expect(company.fields.every((field) => field.owner === "workspace")).toBe(true);
  expect(company.organizationId).toBe(f.orgA);
  expect(company.revision).toBe(1);
  expect(measured.result.get("task")).toEqual({
    organizationId: f.orgA,
    objectKey: "task",
    revision: 0,
    writeRevision: 0,
    retiredFieldIds: [],
    fields: [],
  });
  // The schema revision and fields must come from one statement snapshot for the entire batch.
  expect(measured.statements).toBe(1);
  expect(await readExtensionSchema(ctx(), "company")).toEqual(company);
});
