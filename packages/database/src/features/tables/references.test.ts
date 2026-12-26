import {
  cellReferences,
  columnDefinition,
  createTable,
  mutateRows,
  queryRows,
  referenceableTypes,
  updateTable,
  type MutateRows,
} from "@substrate/contracts/tables/input";

import { organizationApps } from "../../core/apps/schema";
import { entities } from "../../core/entities/schema";
import { entityLinks } from "../../core/links/schema";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../errors";
import { setupDatabase } from "../../testing/database/database";
import { recordFixtures } from "../../testing/records";
import { rejection } from "../../testing/rejection";
import { entityActivity } from "../activity/schema";
import { related } from "../context/records/related";
import { projectRepository } from "../projects/repository";
import { tablesRepository } from "./repository";
import { dataTables, tableRowReferences, tableRows } from "./schema";
import { tableStorage } from "./storage/rows";
import { beforeEach, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const context = (actorEntityId = f.alice, organizationId = f.orgA) =>
  new RepositoryContext(f.db, { organizationId, actorEntityId, userId: "alice" });
const repo = (actorEntityId = f.alice) => tablesRepository(context(actorEntityId));
const requestId = () => crypto.randomUUID();
const recordColumn = (types: readonly string[], multiple = true) =>
  columnDefinition.parse({
    id: crypto.randomUUID(),
    name: "Related",
    type: "record",
    types,
    multiple,
  });

beforeEach(async () => {
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "tables", enabled: true })
    .onConflictDoNothing();
});

test("the map keeps parallel roles and hides both the role and destination after access loss", async () => {
  const target = await repo().create(
    createTable.parse({ requestId: requestId(), name: "Companies" }),
  );
  const columns = ["Buyer", "Reseller"].map((name) =>
    columnDefinition.parse({
      id: requestId(),
      name,
      type: "record",
      types: ["table_row"],
      targetTableId: target.entityId,
    }),
  );
  const source = await repo().create(
    createTable.parse({ requestId: requestId(), name: "Deals", columns }),
  );
  for (const tableId of [target.entityId, source.entityId]) {
    await repo().share({ requestId: requestId(), tableId, actorEntityId: f.bob, level: "view" });
  }
  expect(
    (await repo(f.bob).relationships()).find((table) => table.entityId === source.entityId)
      ?.columns,
  ).toEqual(columns);
  await repo().share({
    requestId: requestId(),
    tableId: target.entityId,
    actorEntityId: f.bob,
    level: null,
  });
  expect(await repo(f.bob).relationships()).toEqual([
    { entityId: source.entityId, name: "Deals", description: "", columns: [] },
  ]);
});

async function tableWith(column = recordColumn(["project", "calendar_event"])) {
  const table = await repo().create(
    createTable.parse({ requestId: requestId(), name: "Tracker", columns: [column] }),
  );
  const write = (mutations: unknown[], actorEntityId = f.alice) =>
    repo(actorEntityId).mutate(
      mutateRows.parse({
        requestId: requestId(),
        tableId: table.entityId,
        expectedSchemaVersion: table.schemaVersion,
        mutations,
      }),
    );
  return { table, column, write };
}

const project = async (name: string, actorEntityId = f.alice) =>
  projectRepository(context(actorEntityId)).create({ name });

test("every referenceable record type can fill a record cell and reads back with its title", async () => {
  const types = referenceableTypes.filter((type) => type !== "table_row");
  const column = recordColumn(types);
  const { write } = await tableWith(column);
  for (const type of types) {
    const made = await recordFixtures[type](context());
    const { rows } = await write([{ action: "create", values: { [column.id]: [made.entityId] } }]);
    expect(rows[0]!.values[column.id]).toEqual([
      { entityType: type, entityId: made.entityId, title: made.title },
    ]);
  }
});

test("cells keep their order, replace on update and never write entity links", async () => {
  const { table, column, write } = await tableWith();
  const [first, second] = [await project("First"), await project("Second")];
  const { rows } = await write([
    { action: "create", values: { [column.id]: [second.entityId, first.entityId] } },
  ]);
  const row = rows[0]!;
  const storage = tableStorage(f.orgA, table.entityId);
  expect(
    await f.db
      .select({ values: storage.values(table.columns) })
      .from(tableRows)
      .innerJoin(storage.table, storage.on(tableRows.entityId))
      .where(eq(tableRows.entityId, row.entityId)),
  ).toEqual([{ values: {} }]);
  expect(cellReferences(row.values[column.id]).map((reference) => reference.title)).toEqual([
    "Second",
    "First",
  ]);
  await write([
    {
      action: "update",
      rowId: row.entityId,
      expectedVersion: 1,
      set: { [column.id]: [first.entityId] },
    },
  ]);
  expect((await repo().getRow(table.entityId, row.entityId)).values[column.id]).toEqual([
    { entityType: "project", entityId: first.entityId, title: "First" },
  ]);
  expect(await f.db.select().from(entityLinks)).toEqual([]);
  const [updated] = await f.db
    .select({ changes: entityActivity.changes })
    .from(entityActivity)
    .where(eq(entityActivity.action, "row_updated"));
  expect(updated!.changes).toEqual({
    before: { [column.id]: [second.entityId, first.entityId] },
    after: { [column.id]: [first.entityId] },
  });
  await write([{ action: "update", rowId: row.entityId, expectedVersion: 2, clear: [column.id] }]);
  expect((await repo().getRow(table.entityId, row.entityId)).values).toEqual({});
});

test("individual reference notes survive reorders and unrelated edits, but not unlinking", async () => {
  const { table, column, write } = await tableWith(recordColumn(["project"]));
  const first = await project("First");
  const second = await project("Second");
  const row = (
    await write([{ action: "create", values: { [column.id]: [first.entityId, second.entityId] } }])
  ).rows[0]!;
  const note = { fieldId: column.id, entityId: first.entityId, note: "Only this reference" };
  const patch = async (
    expectedVersion: number,
    changes: Partial<Extract<MutateRows["mutations"][number], { action: "update" }>>,
  ) =>
    (await write([{ action: "update", rowId: row.entityId, expectedVersion, ...changes }]))
      .rows[0]!;
  const noted = await patch(1, { referenceNotes: [note] });
  expect(cellReferences(noted.values[column.id]).map((item) => item.note)).toEqual([
    note.note,
    undefined,
  ]);
  const reordered = await patch(2, { set: { [column.id]: [second.entityId, first.entityId] } });
  expect(cellReferences(reordered.values[column.id]).map((item) => item.note)).toEqual([
    undefined,
    note.note,
  ]);
  await patch(3, {});
  const queried = await repo().query(queryRows.parse({ tableId: table.entityId }));
  expect(cellReferences(queried.rows[0]!.values[column.id])[1]!.note).toBe(note.note);
  const cleared = await patch(4, { referenceNotes: [{ ...note, note: "" }] });
  expect(cellReferences(cleared.values[column.id])[1]!.note).toBeUndefined();
  await patch(5, { referenceNotes: [note] });
  await patch(6, { set: { [column.id]: [second.entityId] } });
  const relinked = await patch(7, { set: { [column.id]: [first.entityId, second.entityId] } });
  expect(cellReferences(relinked.values[column.id]).every((item) => item.note === undefined)).toBe(
    true,
  );
  const activities = await f.db
    .select({ changes: entityActivity.changes })
    .from(entityActivity)
    .where(eq(entityActivity.entityId, table.entityId));
  expect(JSON.stringify(activities)).not.toContain(note.note);
});

test("reference note edits require readable endpoints and never expose notes in locked cells", async () => {
  const { table, column, write } = await tableWith(recordColumn(["project"]));
  const target = await project("Private");
  const row = (await write([{ action: "create", values: { [column.id]: [target.entityId] } }]))
    .rows[0]!;
  const referenceNotes = [{ fieldId: column.id, entityId: target.entityId, note: "Private note" }];
  await write([{ action: "update", rowId: row.entityId, expectedVersion: 1, referenceNotes }]);
  await f.forActor(f.alice).permissions.grant({
    entityId: table.entityId,
    actorEntityId: f.bob,
    level: "edit",
  });
  expect((await repo(f.bob).getRow(table.entityId, row.entityId)).values[column.id]).toEqual([
    { entityType: "project", entityId: target.entityId, title: null },
  ]);
  expect(
    await rejection(
      write([{ action: "update", rowId: row.entityId, expectedVersion: 2, referenceNotes }], f.bob),
    ),
  ).toBeInstanceOf(ValidationError);
  await projectRepository(context()).share(target.entityId, f.bob, "view");
  expect(
    cellReferences((await repo(f.bob).getRow(table.entityId, row.entityId)).values[column.id])[0]!
      .note,
  ).toBe("Private note");
  await f.forActor(f.alice).permissions.revoke({ entityId: table.entityId, actorEntityId: f.bob });
  expect(await rejection(repo(f.bob).getRow(table.entityId, row.entityId))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(
    await rejection(
      write([{ action: "update", rowId: row.entityId, expectedVersion: 2, referenceNotes }], f.bob),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect((await repo().getRow(table.entityId, row.entityId)).version).toBe(2);
});

test("invalid reference note batches roll back versions and reference changes", async () => {
  const { table, column, write } = await tableWith(recordColumn(["project"]));
  const first = await project("First");
  const second = await project("Second");
  const row = (await write([{ action: "create", values: { [column.id]: [first.entityId] } }]))
    .rows[0]!;
  const note = { fieldId: column.id, entityId: first.entityId, note: "Saved" };
  for (const changes of [
    { referenceNotes: [{ ...note, entityId: second.entityId }] },
    { referenceNotes: [{ ...note, fieldId: crypto.randomUUID() }] },
    { referenceNotes: [note, note] },
    { clear: [column.id], referenceNotes: [note] },
  ])
    expect(
      await rejection(
        write([{ action: "update", rowId: row.entityId, expectedVersion: 1, ...changes }]),
      ),
    ).toBeInstanceOf(ValidationError);
  const unchanged = await repo().getRow(table.entityId, row.entityId);
  expect(unchanged.version).toBe(1);
  expect(unchanged.values[column.id]).toEqual([
    { entityType: "project", entityId: first.entityId, title: "First" },
  ]);
  const added = await write([
    {
      action: "update",
      rowId: row.entityId,
      expectedVersion: 1,
      set: { [column.id]: [first.entityId, second.entityId] },
      referenceNotes: [{ ...note, entityId: second.entityId }],
    },
  ]);
  expect(cellReferences(added.rows[0]!.values[column.id])[1]!.note).toBe("Saved");
});

test("a cell rejects records of other organizations, unknown IDs and types the column does not allow", async () => {
  const { table, column, write } = await tableWith(recordColumn(["project"], false));
  const outside = await projectRepository(context(f.outsider, f.orgB)).create({ name: "Theirs" });
  const contact = await recordFixtures.contact(context());
  const [one, two] = [await project("One"), await project("Two")];
  for (const ids of [[outside.entityId], [crypto.randomUUID()], [contact.entityId]])
    expect(
      await rejection(write([{ action: "create", values: { [column.id]: ids } }])),
    ).toBeInstanceOf(ValidationError);
  expect(
    await rejection(
      write([{ action: "create", values: { [column.id]: [one.entityId, two.entityId] } }]),
    ),
  ).toBeInstanceOf(ValidationError);
  expect((await repo().get(table.entityId)).rowCount).toBe(0);
  expect(await f.db.select().from(tableRowReferences)).toEqual([]);
});

test("a failed batch writes no references", async () => {
  const { table, column, write } = await tableWith();
  const kept = await project("Kept");
  expect(
    await rejection(
      write([
        { action: "create", values: { [column.id]: [kept.entityId] } },
        { action: "create", values: { [column.id]: [crypto.randomUUID()] } },
      ]),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(await f.db.select().from(tableRowReferences)).toEqual([]);
  expect((await repo().get(table.entityId)).rowCount).toBe(0);
});

test("writers need edit on the table and view on each new record; readers see locked placeholders", async () => {
  const { table, column, write } = await tableWith();
  const secret = await project("Secret");
  const shared = await project("Shared");
  await projectRepository(context()).share(shared.entityId, f.bob, "view");
  await f.forActor(f.alice).permissions.grant({
    entityId: table.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  expect(
    await rejection(
      write([{ action: "create", values: { [column.id]: [shared.entityId] } }], f.bob),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  await f.forActor(f.alice).permissions.grant({
    entityId: table.entityId,
    actorEntityId: f.bob,
    level: "edit",
  });
  expect(
    await rejection(
      write([{ action: "create", values: { [column.id]: [secret.entityId] } }], f.bob),
    ),
  ).toBeInstanceOf(ValidationError);
  const { rows } = await write([{ action: "create", values: { [column.id]: [secret.entityId] } }]);
  const row = rows[0]!;
  expect((await repo(f.bob).getRow(table.entityId, row.entityId)).values[column.id]).toEqual([
    { entityType: "project", entityId: secret.entityId, title: null },
  ]);
  for (const patch of [
    { clear: [column.id] },
    { set: { [column.id]: [shared.entityId] } },
    { set: { [column.id]: [] } },
  ])
    expect(
      await rejection(
        write([{ action: "update", rowId: row.entityId, expectedVersion: 1, ...patch }], f.bob),
      ),
    ).toBeInstanceOf(ValidationError);
  expect((await repo().getRow(table.entityId, row.entityId)).version).toBe(1);
  await write(
    [
      {
        action: "update",
        rowId: row.entityId,
        expectedVersion: 1,
        set: { [column.id]: [secret.entityId, shared.entityId] },
      },
    ],
    f.bob,
  );
  expect((await repo().getRow(table.entityId, row.entityId)).values[column.id]).toEqual([
    { entityType: "project", entityId: secret.entityId, title: "Secret" },
    { entityType: "project", entityId: shared.entityId, title: "Shared" },
  ]);
  const [audit] = await f.db
    .select({ changes: entityActivity.changes })
    .from(entityActivity)
    .where(eq(entityActivity.action, "row_updated"));
  expect(audit!.changes).toEqual({
    before: { [column.id]: [secret.entityId] },
    after: { [column.id]: [secret.entityId, shared.entityId] },
  });
});

test("deleted records and records of disabled apps leave the cell; archived ones cannot be added", async () => {
  const { table, column, write } = await tableWith();
  const gone = await project("Gone");
  const event = await recordFixtures.calendar_event(context());
  const { rows } = await write([
    { action: "create", values: { [column.id]: [gone.entityId, event.entityId] } },
  ]);
  const row = rows[0]!;
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, gone.entityId));
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(
      and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "calendar")),
    );
  expect((await repo().getRow(table.entityId, row.entityId)).values).toEqual({});
  const empty = await repo().query(
    queryRows.parse({
      tableId: table.entityId,
      filters: [{ fieldId: column.id, operator: "is_empty" }],
    }),
  );
  expect(empty.rows.map((item) => item.entityId)).toEqual([row.entityId]);
  const updated = await write([
    {
      action: "update",
      rowId: row.entityId,
      expectedVersion: 1,
      set: { [column.id]: [gone.entityId, event.entityId] },
    },
  ]);
  expect(updated.rows[0]!.values).toEqual({});
  const [audit] = await f.db
    .select({ changes: entityActivity.changes })
    .from(entityActivity)
    .where(eq(entityActivity.action, "row_updated"));
  expect(audit!.changes).toEqual({ before: {}, after: {} });
  const archived = await project("Archived");
  await projectRepository(context()).archive(archived.entityId);
  expect(
    await rejection(write([{ action: "create", values: { [column.id]: [archived.entityId] } }])),
  ).toBeInstanceOf(ValidationError);
});

test("record cells filter by referenced records and refuse sorting and comparisons", async () => {
  const { table, column, write } = await tableWith();
  const [one, two] = [await project("One"), await project("Two")];
  const created = await write([
    { action: "create", values: { [column.id]: [one.entityId] } },
    { action: "create", values: { [column.id]: [two.entityId] } },
    { action: "create" },
  ]);
  // A batch returns its rows in no set order.
  const rows = [one.entityId, two.entityId, undefined].map((id) =>
    created.rows.find((row) => cellReferences(row.values[column.id]).at(0)?.entityId === id)!,
  );
  const find = async (filter: { fieldId: string; operator: string; value?: string | string[] }) =>
    (await repo().query(queryRows.parse({ tableId: table.entityId, filters: [filter] }))).rows.map(
      (row) => row.entityId,
    );
  expect(await find({ fieldId: column.id, operator: "any_of", value: [one.entityId] })).toEqual([
    rows[0]!.entityId,
  ]);
  expect(
    new Set(await find({ fieldId: column.id, operator: "none_of", value: [one.entityId] })),
  ).toEqual(new Set([rows[1]!.entityId, rows[2]!.entityId]));
  expect(new Set(await find({ fieldId: column.id, operator: "is_not_empty" }))).toEqual(
    new Set([rows[0]!.entityId, rows[1]!.entityId]),
  );
  expect(
    await rejection(find({ fieldId: column.id, operator: "eq", value: one.entityId })),
  ).toBeInstanceOf(ValidationError);
  expect(
    await rejection(
      repo().query(
        queryRows.parse({
          tableId: table.entityId,
          sort: { fieldId: column.id, direction: "asc" },
        }),
      ),
    ),
  ).toBeInstanceOf(ValidationError);
});

test("a record column may widen to several records but not narrow to one", async () => {
  const { table, column } = await tableWith();
  const narrowed = columnDefinition.parse({ ...column, multiple: false });
  expect(
    await rejection(
      repo().update(
        updateTable.parse({
          requestId: requestId(),
          tableId: table.entityId,
          expectedSchemaVersion: 1,
          columns: [narrowed],
        }),
      ),
    ),
  ).toBeInstanceOf(ValidationError);
  expect((await f.db.select().from(dataTables)).map((row) => row.schemaVersion)).toEqual([1]);
});

test("related records show both ends of a cell only when the reader opens both", async () => {
  const { table, column, write } = await tableWith();
  const target = await project("Target");
  const { rows } = await write([{ action: "create", values: { [column.id]: [target.entityId] } }]);
  const row = rows[0]!;
  const structure = async (actorEntityId: string, userId: string, entityId: string) => {
    const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId, userId });
    const identity = { userId, organizationId: f.orgA };
    const page = await related(ctx, identity, entityId, { group: "structure" });
    return page.structure!.items.map(({ relation, entityId: id }) => ({ relation, id }));
  };
  expect(await structure(f.alice, "alice", row.entityId)).toContainEqual({
    relation: "reference",
    id: target.entityId,
  });
  expect(await structure(f.alice, "alice", target.entityId)).toContainEqual({
    relation: "referenced_by_row",
    id: row.entityId,
  });
  // Bob can open the table but not the project.
  await f.forActor(f.alice).permissions.grant({
    entityId: table.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  expect(
    (await structure(f.bob, "bob", row.entityId)).some((edge) => edge.relation === "reference"),
  ).toBe(false);
  // Then the project but not the table.
  await f.forActor(f.alice).permissions.revoke({ entityId: table.entityId, actorEntityId: f.bob });
  await projectRepository(context()).share(target.entityId, f.bob, "view");
  expect(
    (await structure(f.bob, "bob", target.entityId)).some(
      (edge) => edge.relation === "referenced_by_row",
    ),
  ).toBe(false);
});

test("retired reference fields hide backlinks and restore the same retained links", async () => {
  const { table, column, write } = await tableWith(recordColumn(["project"]));
  const target = await project("Target");
  const row = (await write([{ action: "create", values: { [column.id]: [target.entityId] } }]))
    .rows[0]!;
  const edges = async () =>
    (
      await related(context(), { userId: "alice", organizationId: f.orgA }, target.entityId, {
        group: "structure",
      })
    ).structure!.items.filter((item) => item.entityId === row.entityId);
  await repo().update(
    updateTable.parse({
      requestId: requestId(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      columns: [{ ...column, retired: true }],
    }),
  );
  expect(await edges()).toEqual([]);
  expect((await repo().getRow(table.entityId, row.entityId)).values[column.id]).toBeUndefined();
  expect(await f.db.select().from(tableRowReferences)).toHaveLength(1);
  await repo().update(
    updateTable.parse({
      requestId: requestId(),
      tableId: table.entityId,
      expectedSchemaVersion: 2,
      columns: [column],
    }),
  );
  expect(await edges()).toEqual([
    expect.objectContaining({ relation: "referenced_by_row", entityId: row.entityId }),
  ]);
});
