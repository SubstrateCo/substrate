import { createTable, mutateRows, updateTable } from "@substrate/contracts/tables/input";

import { organizationApps } from "../../../core/apps/schema";
import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { projectRepository } from "../../projects/repository";
import { tablesRepository } from "../../tables/repository";
import { tableRowReferences } from "../../tables/schema";
import { related } from "./related";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const context = (actorEntityId = f.alice, userId = "alice", organizationId = f.orgA) =>
  new RepositoryContext(f.db, { organizationId, actorEntityId, userId });
const identity = () => ({ userId: "alice", organizationId: f.orgA });

async function references() {
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "tables", enabled: true })
    .onConflictDoNothing();
  const columns = [
    {
      id: crypto.randomUUID(),
      type: "record",
      name: "Customer",
      inverseName: "Orders",
      description: "The customer for this order.",
      types: ["project"],
      multiple: true,
    },
    {
      id: crypto.randomUUID(),
      type: "record",
      name: "Supplier",
      types: ["project"],
      multiple: true,
    },
  ];
  const repo = tablesRepository(context());
  const table = await repo.create(
    createTable.parse({ requestId: crypto.randomUUID(), name: "Orders", columns }),
  );
  const target = await projectRepository(context()).create({ name: "Customer project" });
  const row = (
    await repo.mutate(
      mutateRows.parse({
        requestId: crypto.randomUUID(),
        tableId: table.entityId,
        expectedSchemaVersion: 1,
        mutations: [
          {
            action: "create",
            values: Object.fromEntries(columns.map((column) => [column.id, [target.entityId]])),
          },
        ],
      }),
    )
  ).rows[0]!;
  await f.db
    .update(tableRowReferences)
    .set({ note: "Primary customer\nRenew in June." })
    .where(
      and(
        eq(tableRowReferences.organizationId, f.orgA),
        eq(tableRowReferences.rowEntityId, row.entityId),
        eq(tableRowReferences.columnId, columns[0]!.id),
      ),
    );
  return { columns, table, target, row, repo };
}

test("related preserves separate field edges and notes, with labels in both directions", async () => {
  const { columns, target, row } = await references();
  for (const [anchor, other, relation, direction] of [
    [row.entityId, target.entityId, "reference", "outgoing"],
    [target.entityId, row.entityId, "referenced_by_row", "incoming"],
  ] as const) {
    const page = (await related(context(), identity(), anchor, { group: "structure" })).structure!;
    const edges = page.items.filter((item) => item.entityId === other);
    expect(edges).toHaveLength(2);
    expect(edges).toContainEqual(
      expect.objectContaining({
        fieldId: columns[0]!.id,
        label: direction === "outgoing" ? "Customer" : "Orders",
        description: "The customer for this order.",
        note: "Primary customer\nRenew in June.",
        direction,
        relation,
      }),
    );
    const second = edges.find((item) => item.fieldId === columns[1]!.id)!;
    expect(second.direction).toBe(direction);
    expect(second.note).toBeUndefined();
    expect(second.description).toBeUndefined();
    expect(second.label).toBe(direction === "outgoing" ? "Supplier" : undefined);
  }
});

test("related field pages do not skip references to the same record", async () => {
  const { columns, target, row } = await references();
  for (const anchor of [row.entityId, target.entityId]) {
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = (
        await related(context(), identity(), anchor, { group: "structure", limit: 1, cursor })
      ).structure!;
      seen.push(...page.items.flatMap((item) => (item.fieldId ? [item.fieldId] : [])));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(seen.toSorted()).toEqual(columns.map((column) => column.id).toSorted());
    const filtered = await related(context(), identity(), anchor, { fieldId: columns[0]!.id });
    expect(filtered.structure!.items.map((item) => item.fieldId)).toEqual([columns[0]!.id]);
    expect(filtered.structure!.nextCursor).toBeNull();
    expect(filtered.links).toBeUndefined();
    expect(filtered.messages).toBeUndefined();
    expect(
      (await related(context(), identity(), anchor, { fieldId: crypto.randomUUID() })).structure!
        .items,
    ).toEqual([]);
  }
  expect(
    await rejection(
      related(context(), identity(), row.entityId, { fieldId: columns[0]!.id, group: "links" }),
    ),
  ).toBeInstanceOf(ValidationError);
});

test("field metadata and notes require access to both ends and the same organization", async () => {
  const { columns, table, target, row } = await references();
  const bob = context(f.bob, "bob");
  const bobIdentity = { userId: "bob", organizationId: f.orgA };
  await f.forActor(f.alice).permissions.grant({
    entityId: table.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  expect(
    (await related(bob, bobIdentity, row.entityId, { fieldId: columns[0]!.id })).structure!.items,
  ).toEqual([]);
  await f.forActor(f.alice).permissions.revoke({ entityId: table.entityId, actorEntityId: f.bob });
  await projectRepository(context()).share(target.entityId, f.bob, "view");
  expect(
    (await related(bob, bobIdentity, target.entityId, { fieldId: columns[0]!.id })).structure!
      .items,
  ).toEqual([]);
  expect(
    await rejection(related(bob, bobIdentity, row.entityId, { fieldId: columns[0]!.id })),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(
      related(
        context(f.outsider, "outsider", f.orgB),
        { userId: "outsider", organizationId: f.orgB },
        target.entityId,
        { fieldId: columns[0]!.id },
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test("retired fields hide their metadata and notes from both ends", async () => {
  const { columns, table, target, row, repo } = await references();
  await repo.update(
    updateTable.parse({
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      columns: columns.map((column) => ({ ...column, retired: true })),
    }),
  );
  for (const anchor of [row.entityId, target.entityId])
    expect(
      (await related(context(), identity(), anchor, { fieldId: columns[0]!.id })).structure!.items,
    ).toEqual([]);
});
