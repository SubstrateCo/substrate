import type { VariantCatalog } from "@substrate/contracts/objects/variants";

import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { mcpFixture } from "../../../testing/agent-work/mcp";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries, selectsFrom } from "../../../testing/queries";
import { recordFixtures } from "../../../testing/records";
import { rejection } from "../../../testing/rejection";
import { dealVariantScope, publishVariantCatalog } from "../../objects/variants/catalog";
import { recordMetadata } from "./metadata";
import { expect, test } from "bun:test";

const f = setupDatabase();
const context = () =>
  new RepositoryContext(f.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
    userId: "alice",
  });
const catalog = (): VariantCatalog => {
  const id = crypto.randomUUID();
  return {
    defaultVariantId: id,
    variants: [{ id, name: "Standard", fields: [] }],
    lifecycles: [],
  };
};

for (const type of ["project", "task", "deal", "table", "table_row"] as const) {
  test(`unconfigured ${type} metadata issues no separate variant catalog reads`, async () => {
    await mcpFixture(f);
    const made = await recordFixtures[type](context());
    const { entity } = await context().requireAccess(made.entityId, "view");
    const recorded = recordQueries();
    const metadata = await recordMetadata(
      new RepositoryContext(recorded.db, context().scope),
      entity,
    );
    expect(metadata.objects.length).toBeGreaterThan(0);
    expect(metadata).not.toHaveProperty("variants");
    expect(
      recorded.queries.filter((query) => selectsFrom(query, "object_variant_catalogs")),
    ).toHaveLength(0);
    expect(JSON.stringify(metadata)).not.toContain("variantsConfigured");
  });
}

test("project metadata supplies a task catalog and task metadata supplies its selection", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const project = await f.forActor(f.alice).projects.create({ name: "Review" });
  const published = catalog();
  await publishVariantCatalog(
    context(),
    { objectKey: "task", scopeId: project.entityId },
    0,
    published,
  );
  const discovery = await fixture.call(
    "get_record",
    { recordId: project.entityId, includeMetadata: true },
    turn,
  );
  expect(discovery.metadata?.variants).toEqual({
    catalog: published,
    revision: 1,
    availableStateIds: [],
  });
  const task = await fixture.call(
    "create_task",
    {
      requestId: crypto.randomUUID(),
      projectId: project.entityId,
      title: "Review",
      variant: { variantId: published.defaultVariantId!, expectedRevision: 1, expectedVersion: 0 },
    },
    turn,
  );
  const read = await fixture.call("get_record", { recordId: task.id, includeMetadata: true }, turn);
  expect(read.metadata?.variants).toMatchObject({
    catalog: published,
    revision: 1,
    selection: { variantId: published.defaultVariantId, revision: 1, version: 1 },
    availableStateIds: [],
  });
  expect(await fixture.call("get_record", { recordId: task.id }, turn)).not.toHaveProperty(
    "metadata",
  );
});

test("deal/table record metadata exposes only configured catalogs", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const dealCatalog = catalog();
  await publishVariantCatalog(context(), dealVariantScope, 0, dealCatalog);
  const deal = await recordFixtures.deal(context());
  expect(
    (await fixture.call("get_record", { recordId: deal.entityId, includeMetadata: true }, turn))
      .metadata?.variants,
  ).toMatchObject({ catalog: dealCatalog, revision: 1 });
  const table = await recordFixtures.table(context());
  expect(
    (await fixture.call("get_record", { recordId: table.entityId, includeMetadata: true }, turn))
      .metadata,
  ).not.toHaveProperty("variants");
  const tableCatalog = catalog();
  await publishVariantCatalog(
    context(),
    { objectKey: "table_row", scopeId: table.entityId },
    0,
    tableCatalog,
  );
  expect(
    (await fixture.call("get_record", { recordId: table.entityId, includeMetadata: true }, turn))
      .metadata?.variants,
  ).toEqual({ catalog: tableCatalog, revision: 1, availableStateIds: [] });
  const rows = await fixture.call(
    "mutate_table_rows",
    {
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      mutations: [{ action: "create", values: {} }],
    },
    turn,
  );
  expect(
    (
      await fixture.call(
        "get_record",
        { recordId: rows.rows[0]!.entityId, includeMetadata: true },
        turn,
      )
    ).metadata?.variants,
  ).toMatchObject({
    catalog: tableCatalog,
    revision: 1,
    selection: { variantId: tableCatalog.defaultVariantId, revision: 1, version: 1 },
  });
  const bob = f.forActor(f.bob);
  const privateProject = await bob.projects.create({ name: "Private catalog" });
  expect(
    await rejection(
      fixture.call(
        "get_record",
        { recordId: privateProject.entityId, includeMetadata: true },
        turn,
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("follow-up creation refuses unconfigured variants without creating a task or source link", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const project = await f.forActor(f.alice).projects.create({ name: "Follow ups" });
  const company = await recordFixtures.company(context());
  const before = await fixture.call("list_tasks", {}, turn);
  const linkedBefore = await fixture.call("get_record", { recordId: company.entityId }, turn);
  expect(
    await rejection(
      fixture.call(
        "create_task",
        {
          requestId: crypto.randomUUID(),
          projectId: project.entityId,
          sourceRecordId: company.entityId,
          title: "Must not exist",
          variant: { variantId: crypto.randomUUID(), expectedRevision: 1, expectedVersion: 0 },
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(await fixture.call("list_tasks", {}, turn)).toEqual(before);
  expect(await fixture.call("get_record", { recordId: company.entityId }, turn)).toEqual(
    linkedBefore,
  );
});
