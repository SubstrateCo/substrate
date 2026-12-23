import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import type { JsonObject } from "@substrate/contracts/harness-runtime";
import { createInterface } from "@substrate/contracts/interfaces/definition";
import { columnDefinition, createTable, mutateRows } from "@substrate/contracts/tables/input";

import { organizationApps } from "../../core/apps/schema";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, AppDisabledError, ValidationError } from "../../errors";
import { unexpectedFileReader } from "../../testing/agent-work/tool-execution";
import { connectCalendar, providerEvent, syncCalendarEvents } from "../../testing/calendar";
import { setupDatabase } from "../../testing/database/database";
import { recordQueries } from "../../testing/queries";
import { rejection } from "../../testing/rejection";
import { entityActivity } from "../activity/schema";
import { tablesRepository } from "../tables/repository";
import { executeInterfaceCall } from "./calls";
import { interfacesRepository } from "./repository";
import { beforeEach, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const context = (actorEntityId: string) =>
  new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId });
const session = (userId: string) => ({ userId, organizationId: f.orgA });

beforeEach(async () => {
  await f.db.insert(organizationApps).values(
    (["tables", "interfaces"] as const).map((appId) => ({
      organizationId: f.orgA,
      appId,
      enabled: true,
    })),
  );
  await f.verifyEmails();
});

/** Alice's table with one row, and her interface over it, shared with Bob for viewing. */
async function setup() {
  const column = columnDefinition.parse({ id: crypto.randomUUID(), name: "Stage", type: "text" });
  const tables = tablesRepository(context(f.alice));
  const table = await tables.create(
    createTable.parse({ requestId: crypto.randomUUID(), name: "Orders", columns: [column] }),
  );
  const { rows } = await tables.mutate(
    mutateRows.parse({
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      mutations: [{ action: "create", values: { [column.id]: "Lead" } }],
    }),
  );
  const board = await interfacesRepository(context(f.alice)).create(
    createInterface.parse({
      requestId: crypto.randomUUID(),
      name: "Orders board",
      definition: { spec: { root: "page", elements: { page: { type: "Separator" } } } },
    }),
  );
  await interfacesRepository(context(f.alice)).share({
    requestId: crypto.randomUUID(),
    interfaceId: board.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  const call = (tool: string, input: JsonObject, version = 1) => ({
    organizationId: f.orgA,
    interfaceId: board.entityId,
    version,
    tool,
    input,
  });
  const edit = () =>
    call("mutate_table_rows", {
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      mutations: [
        {
          action: "update",
          rowId: rows[0]!.entityId,
          expectedVersion: 1,
          set: { [column.id]: "Won" },
        },
      ],
    });
  // SAFETY: the tests pass tool names from the interface allowlist, or test that others fail.
  const run = (userId: string, value: ReturnType<typeof call>) =>
    executeInterfaceCall(
      f.db,
      session(userId),
      value as Parameters<typeof executeInterfaceCall>[2],
      unexpectedFileReader,
    );
  return { table, column, row: rows[0]!, board, call, edit, run };
}

test("a viewer's script reads only the data the viewer can read, not the interface author's", async () => {
  const { table, call, run } = await setup();
  const read = call("query_table_rows", { tableId: table.entityId });
  expect((await run("alice", read)).result).toMatchObject({ items: [expect.anything()] });
  expect(await rejection(run("bob", read))).toBeInstanceOf(AccessDeniedError);
  await tablesRepository(context(f.alice)).share({
    requestId: crypto.randomUUID(),
    tableId: table.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  expect((await run("bob", read)).result).toMatchObject({ items: [expect.anything()] });
});

test("a script call reads the enabled apps once", async () => {
  const { table, call } = await setup();
  const recorded = recordQueries();
  const result = await executeInterfaceCall(
    recorded.db,
    session("alice"),
    // SAFETY: query_table_rows is on the interface allowlist.
    call("query_table_rows", { tableId: table.entityId }) as Parameters<
      typeof executeInterfaceCall
    >[2],
    unexpectedFileReader,
  );
  expect(result.result).toMatchObject({ items: [expect.anything()] });
  // The interfaces check and the tool's own app check share one read. Before: 2.
  expect(
    recorded.queries.filter((query) => query.includes('from "organization_apps"')),
  ).toHaveLength(1);
});

test("a write from a viewer without edit access is refused and changes nothing", async () => {
  const { table, column, row, edit, run } = await setup();
  await tablesRepository(context(f.alice)).share({
    requestId: crypto.randomUUID(),
    tableId: table.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  expect(await rejection(run("bob", edit()))).toBeInstanceOf(AccessDeniedError);
  const stored = await tablesRepository(context(f.alice)).getRow(table.entityId, row.entityId);
  expect(stored).toMatchObject({ version: 1, values: { [column.id]: "Lead" } });
  const audit = await f.db
    .select()
    .from(entityActivity)
    .where(
      and(eq(entityActivity.entityId, table.entityId), eq(entityActivity.actorEntityId, f.bob)),
    );
  expect(audit).toEqual([]);
});

test("an allowed write runs as the viewer and is recorded as theirs", async () => {
  const { table, column, row, edit, run } = await setup();
  await tablesRepository(context(f.alice)).share({
    requestId: crypto.randomUUID(),
    tableId: table.entityId,
    actorEntityId: f.bob,
    level: "edit",
  });
  await run("bob", edit());
  expect(
    await tablesRepository(context(f.alice)).getRow(table.entityId, row.entityId),
  ).toMatchObject({ version: 2, values: { [column.id]: "Won" } });
  const [audit] = await f.db
    .select({ actor: entityActivity.actorEntityId })
    .from(entityActivity)
    .where(
      and(eq(entityActivity.entityId, table.entityId), eq(entityActivity.action, "row_updated")),
    );
  expect(audit?.actor).toBe(f.bob);
});

test("a shared interface reads each viewer's own calendars and can save an event in a table", async () => {
  const { table, column, call, run } = await setup();
  const alice = await connectCalendar(f.db, { userId: "alice", organizationId: f.orgA });
  const bob = await connectCalendar(f.db, { userId: "bob", organizationId: f.orgA });
  await syncCalendarEvents(f.db, alice.calendar.entityId, [
    providerEvent({ providerEventId: "alice-meeting", title: "Alice meeting" }),
  ]);
  await syncCalendarEvents(f.db, bob.calendar.entityId, [
    providerEvent({ providerEventId: "bob-meeting", title: "Bob meeting" }),
  ]);
  const week = { from: "2026-01-01T00:00:00Z", until: "2026-01-08T00:00:00Z" };
  expect((await run("bob", call("list_calendars", {}))).result).toMatchObject({
    items: [{ entityId: bob.calendar.entityId }],
  });
  const events = mcpTools.list_calendar_events.output.parse(
    (await run("alice", call("list_calendar_events", week))).result,
  );
  expect(events.items.map((event) => event.title)).toEqual(["Alice meeting"]);
  const eventId = events.items[0]!.entityId;
  expect((await run("alice", call("get_record", { recordId: eventId }))).result).toMatchObject({
    type: "calendar_event",
    title: "Alice meeting",
  });
  expect(await rejection(run("bob", call("get_record", { recordId: eventId })))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect((await run("bob", call("list_calendar_events", week))).result).toMatchObject({
    items: [{ title: "Bob meeting" }],
  });
  await run(
    "alice",
    call("mutate_table_rows", {
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: 1,
      mutations: [{ action: "create", values: { [column.id]: events.items[0]!.title } }],
    }),
  );
  expect(
    (await run("alice", call("query_table_rows", { tableId: table.entityId }))).result,
  ).toMatchObject({
    items: expect.arrayContaining([
      expect.objectContaining({ values: { [column.id]: "Alice meeting" } }),
    ]),
  });

  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(
      and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "calendar")),
    );
  expect(await rejection(run("alice", call("list_calendars", {})))).toBeInstanceOf(
    AppDisabledError,
  );
});

test("a tool outside the interface allowlist is refused before it runs", async () => {
  const { table, row, call, run } = await setup();
  const remove = call("delete_table_rows", {
    requestId: crypto.randomUUID(),
    tableId: table.entityId,
    expectedSchemaVersion: 1,
    mutations: [{ action: "delete", rowId: row.entityId, expectedVersion: 1 }],
  });
  expect(await rejection(run("alice", remove))).toHaveProperty("name", "ZodError");
  expect(
    await tablesRepository(context(f.alice)).getRow(table.entityId, row.entityId),
  ).toBeDefined();
});

test("workspace tools need no separate interface registration and run with viewer ownership", async () => {
  const { call, run } = await setup();
  const created = mcpTools.create_table.output.parse(
    (
      await run(
        "bob",
        call("create_table", {
          requestId: crypto.randomUUID(),
          name: "Bob's notes",
          columns: [{ id: crypto.randomUUID(), name: "Note", type: "text" }],
        }),
      )
    ).result,
  );
  expect(
    (await run("bob", call("get_record", { recordId: created.entityId }))).result,
  ).toMatchObject({
    type: "table",
    detail: {
      table: {
        name: "Bob's notes",
        level: "owner",
        members: [{ actorEntityId: f.bob, level: "owner" }],
      },
    },
  });
});

test("agent-only tools and approval-required tools are denied rather than executed", async () => {
  const { call, run } = await setup();
  for (const tool of ["list_routines", "reply", "share_table", "save_handoff"])
    expect(await rejection(run("alice", call(tool, {})))).toHaveProperty("name", "ZodError");
});

test("a person who cannot open the interface cannot call tools through it", async () => {
  const { board, table, call, run } = await setup();
  await interfacesRepository(context(f.alice)).share({
    requestId: crypto.randomUUID(),
    interfaceId: board.entityId,
    actorEntityId: f.bob,
    level: null,
  });
  expect(await rejection(run("bob", call("list_tables", {})))).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(run("bob", call("query_table_rows", { tableId: table.entityId }))),
  ).toBeInstanceOf(AccessDeniedError);
});

test("a call names an existing version, and the tool's own app must be enabled", async () => {
  const { call, run } = await setup();
  expect(await rejection(run("alice", call("list_tables", {}, 9)))).toBeInstanceOf(ValidationError);
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "tables")));
  expect(await rejection(run("alice", call("list_tables", {})))).toBeInstanceOf(AppDisabledError);
});
