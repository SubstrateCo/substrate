import { pictureObjectKey } from "@substrate/contracts/files/pictures";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { session, user } from "../../core/authentication/schema";
import { organizationBilling } from "../../core/billing/schema";
import { RepositoryEffects } from "../../core/effects";
import { objectTableName, workspaceSchemaName } from "../../core/objects/storage/names";
import { organizationStorage, storageCandidates } from "../../core/storage/schema";
import { measureDatabaseWork } from "../../measurement";
import { setupDatabase } from "../../testing/database/database";
import { organizationPurgeFixture } from "../../testing/organization-purge";
import { setupPurgeRuntime } from "../../testing/purge-runtime";
import { rejection } from "../../testing/rejection";
import { meetingCalls, meetingEndpoints } from "../meetings/schema";
import { messagingMessages } from "../messaging/schema";
import { objectVariantCatalogs, objectVariantRecords } from "../objects/variants/schema";
import { dataTables } from "../tables/schema";
import { endOrganizationMeetings, purgeOrganization, purgeSteps } from "./purge";
import { expect, spyOn, test } from "bun:test";
import { and, eq, isNull, or, sql } from "drizzle-orm";

const f = setupDatabase();
const runtime = setupPurgeRuntime();
const a = workspaceSchemaName({ organizationId: f.orgA });
const b = workspaceSchemaName({ organizationId: f.orgB });
/**
 * Hints may name the purged organization until the relay prunes them. Storage candidates record
 * the objects left to delete; the test checks them below.
 */
const exempt = new Set(["realtime_outbox", "storage_candidates"]);

test("purging scoped variant catalogs removes their records and keeps another workspace's catalog", async () => {
  const project = crypto.randomUUID();
  const task = crypto.randomUUID();
  const otherProject = crypto.randomUUID();
  for (const [id, type, container] of [
    [project, "project", project],
    [task, "task", project],
  ] as const)
    await f.db.execute(sql`INSERT INTO entities
      (organization_id, entity_id, entity_type, access_entity_id, workspace_level)
      VALUES (${f.orgA}, ${id}, ${type}, ${container}, ${type === "project" ? "edit" : null})`);
  for (const [objectKey, scopeId, entityId] of [["task", project, task]] as const) {
    await f.db.execute(sql`INSERT INTO ${objectVariantCatalogs}
      (organization_id, object_key, scope_id, catalog)
      VALUES (${f.orgA}, ${objectKey}, ${scopeId}, '{"variants":[]}')`);
    await f.db.insert(objectVariantRecords).values({
      organizationId: f.orgA,
      objectKey,
      scopeId,
      entityId,
      variantId: crypto.randomUUID(),
      revision: 1,
    });
  }
  await f.db.execute(sql`INSERT INTO entities
    (organization_id, entity_id, entity_type, access_entity_id)
    VALUES (${f.orgB}, ${otherProject}, 'project', ${otherProject})`);
  await f.db.execute(sql`INSERT INTO ${objectVariantCatalogs}
    (organization_id, object_key, scope_id, catalog)
    VALUES (${f.orgB}, 'task', ${otherProject}, '{"variants":[]}')`);
  expect(await f.db.select().from(objectVariantRecords)).toHaveLength(1);
  const kept = await f.db
    .select()
    .from(objectVariantCatalogs)
    .where(eq(objectVariantCatalogs.organizationId, f.orgB));
  await purgeOrganization(runtime().db, f.orgA);
  expect(await f.db.select().from(objectVariantRecords)).toEqual([]);
  expect(await f.db.select().from(objectVariantCatalogs)).toEqual(kept);
});

/** Every row of every table, as JSON text, so a table added later is covered without a change. */
async function allRows() {
  const tables = await f.db.execute<{ schema: string; name: string }>(
    sql`SELECT schemaname AS schema, tablename AS name FROM pg_tables
      WHERE schemaname = 'public' OR schemaname IN (SELECT schema_name FROM workspace_schemas)
      ORDER BY schemaname, tablename`,
  );
  const rows = new Map<string, string[]>();
  for (const { schema, name } of tables)
    rows.set(
      schema === "public" ? name : `${schema}.${name}`,
      (
        await f.db.execute<{ row: string }>(
          sql`SELECT row_to_json(t)::text AS row FROM ${sql.identifier(schema)}.${sql.identifier(name)} t`,
        )
      ).map((row) => row.row),
    );
  return rows;
}

/** The column of each table whose primary key is a single uuid. */
async function uuidKeys() {
  const keys = await f.db.execute<{ table: string; key: string }>(sql`
    SELECT CASE WHEN n.nspname = 'public' THEN c.relname::text
      ELSE n.nspname || '.' || c.relname END AS table, a.attname AS key
    FROM pg_index i
    JOIN pg_class c ON c.oid = i.indrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = i.indkey[0]
    WHERE i.indisprimary AND i.indnatts = 1 AND a.atttypid = 'uuid'::regtype
      AND (n.nspname = 'public' OR n.nspname IN (SELECT schema_name FROM workspace_schemas))`);
  return new Map(keys.map((row) => [row.table, row.key]));
}

/** Whether a row holds the organization's id or the id of one of its rows, in any column. */
const naming = (organizationId: string, ids: Set<string>) => (row: string) =>
  row.includes(organizationId) || [...ids].some((id) => row.includes(id));

/**
 * The ids of the organization's rows: the uuid key of each row that names the organization, or
 * names a row that does, and so on. A call hosted by the organization makes its endpoints, their
 * connections, and the tracks that pull from them the organization's too.
 */
async function ownedIds(rows: Map<string, string[]>, organizationId: string) {
  const keys = await uuidKeys();
  const ids = new Set<string>();
  for (let grew = true; grew;) {
    grew = false;
    const names = naming(organizationId, ids);
    for (const [table, list] of rows) {
      const key = keys.get(table);
      if (!key || exempt.has(table)) continue;
      for (const row of list) {
        const id = keyOf(row, key);
        if (ids.has(id) || !names(row)) continue;
        ids.add(id);
        grew = true;
      }
    }
  }
  return ids;
}

function keyOf(row: string, key: string) {
  // SAFETY: row_to_json returns an object, and the key column of these tables is a uuid.
  return (JSON.parse(row) as Record<string, string>)[key]!;
}

/** The rows of each checked table that pass `keep`, without tables left empty. */
function select(rows: Map<string, string[]>, keep: (table: string, row: string) => boolean) {
  return Object.fromEntries(
    [...rows].flatMap(([table, list]) => {
      const kept = exempt.has(table) ? [] : list.filter((row) => keep(table, row));
      return kept.length ? [[table, kept] as const] : [];
    }),
  );
}

/** Tables with a column that holds an organization id. */
async function organizationTables() {
  const rows = await f.db.execute<{ table: string }>(sql`
    SELECT DISTINCT CASE WHEN c.table_schema = 'public' THEN c.table_name::text
      ELSE c.table_schema || '.' || c.table_name END AS table FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema IN ('public', ${a}) AND t.table_type = 'BASE TABLE'
      AND c.column_name LIKE '%organization\_id'
    ORDER BY 1`);
  return rows.map((row) => row.table);
}

/**
 * Builds the fixture and records which rows are A's. `expectPurged` then checks that no row names
 * A and that every other row is still there, unchanged.
 */
async function purgeScenario() {
  const fixture = await organizationPurgeFixture(f);
  const before = await allRows();
  const ids = await ownedIds(before, f.orgA);
  const names = naming(f.orgA, ids);
  const kept = select(before, (_, row) => !names(row));
  async function expectPurged() {
    expect(await f.db.execute(sql`SELECT FROM pg_namespace WHERE nspname = ${a}`)).toHaveLength(0);
    const after = await allRows();
    // A kept row may have named A in a column the purge cleared, such as who settled a thread,
    // so its own key does not count.
    const keys = await uuidKeys();
    const withoutOwnKey = (table: string, row: string) => {
      const key = keys.get(table);
      return key ? row.replace(`"${key}":"${keyOf(row, key)}"`, "") : row;
    };
    expect(select(after, (table, row) => names(withoutOwnKey(table, row)))).toEqual({});
    // Ending A's part in B's call claims the call, which counts its version up.
    const comparable = (table: string, row: string) =>
      table === "meeting_calls" ? row.replace(/"version":\d+/, "") : row;
    const now = new Map(
      [...after].map(([table, list]) => [
        table,
        new Set(list.map((row) => comparable(table, row))),
      ]),
    );
    expect(
      select(
        new Map(Object.entries(kept)),
        (table, row) => !now.get(table)?.has(comparable(table, row)),
      ),
    ).toEqual({});
  }
  return { fixture, before, names, expectPurged };
}

test("a live organization without a binding cannot be treated as a completed retry", async () => {
  await f.db.execute(sql`DELETE FROM public.workspace_schemas WHERE organization_id = ${f.orgA}`);
  const error = await rejection(purgeOrganization(runtime().db, f.orgA));
  expect(error.message).toBe("Workspace is not ready for purge: missing.");
  expect(
    await f.db.execute(sql`SELECT FROM public.organization WHERE id = ${f.orgA}`),
  ).toHaveLength(1);
});

test("the fixture owner cannot bypass the restricted purge role", async () => {
  const error = await rejection(purgeOrganization(f.db, f.orgA));
  expect(error.message).toBe("Workspace is not ready for purge: unsafe.");
});

test.each(["missing", "unsafe"] as const)(
  "%s runtime grants stop purge before any batch commits",
  async (status) => {
    await organizationPurgeFixture(f);
    const before = await allRows();
    // A surrounding transaction would hide committed damage from earlier batches.
    if (status === "missing")
      await f.db.execute(sql`REVOKE SELECT ON ${sql.identifier(a)}.tasks FROM ${runtime().role}`);
    else
      await f.db.execute(sql`GRANT EXECUTE ON FUNCTION public.workspace_runtime_role() TO PUBLIC`);
    try {
      const error = await rejection(purgeOrganization(runtime().db, f.orgA, { batchSize: 2 }));
      expect(error.message).toBe(`Workspace is not ready for purge: ${status}.`);
      const after = await allRows();
      const changed = [...before].flatMap(([table, rows]) =>
        Bun.deepEquals(rows.sort(), after.get(table)?.sort()) ? [] : [table],
      );
      expect(changed).toEqual([]);
    } finally {
      await f.db.execute(
        sql`REVOKE EXECUTE ON FUNCTION public.workspace_runtime_role() FROM PUBLIC`,
      );
    }
  },
);

test("purging an organization removes every row that names it and keeps the other organization's data", async () => {
  const { fixture, before, names, expectPurged } = await purgeScenario();
  // The fixture fills every table that holds organization data, so a new table must join it.
  const reached = select(before, (_, row) => names(row));
  expect((await organizationTables()).filter((table) => !(table in reached))).toEqual([]);
  for (const table of ["projects", "tasks"]) {
    expect(reached[`${a}.${table}`]?.length).toBeGreaterThan(0);
    expect(before.get(`${b}.${table}`)?.length).toBeGreaterThan(0);
  }
  const customTables = await f.db
    .select({ organizationId: dataTables.organizationId, entityId: dataTables.entityId })
    .from(dataTables);
  expect(customTables.some((table) => table.organizationId === f.orgB)).toBe(true);
  for (const table of customTables) {
    const schema = workspaceSchemaName({ organizationId: table.organizationId });
    const name = `${schema}.${objectTableName(table.entityId)}`;
    expect(before.get(name)?.length).toBeGreaterThan(0);
    if (table.organizationId === f.orgA) expect(reached[name]?.length).toBeGreaterThan(0);
  }

  const { result, statements } = await measureDatabaseWork(() =>
    purgeOrganization(runtime().db, f.orgA),
  );
  // The 55 statements that verify readiness and end three live calls, then one per batch: every batch here
  // is short, so each bounded delete takes one statement. The external connection adds eleven:
  // its transaction, one batch read, seven cleanup statements and its connection delete.
  // One additional batch clears direct reply targets before deleting messages.
  // Tables add a reference-leaf delete, a primary-column reset, and one child-entity batch.
  expect(statements).toBeLessThanOrEqual(108);
  const hints = result.committed.flatMap((committed) => committed.hints);
  expect(hints).toContainEqual({
    audience: realtimeKeys.organization(f.orgA),
    domain: "organization",
  });
  expect(hints).toContainEqual({
    audience: realtimeKeys.conversation(fixture.conversations.hostedByB.id),
    domain: "messaging",
  });

  await expectPurged();
  // B's billing and storage counter stay; A's went with the organization.
  expect(
    (await f.db.select().from(organizationBilling)).map(({ organizationId, stripeCustomerId }) => ({
      organizationId,
      stripeCustomerId,
    })),
  ).toEqual([{ organizationId: f.orgB, stripeCustomerId: null }]);
  expect(
    (await f.db.select().from(organizationStorage)).map(({ organizationId, usedBytes }) => ({
      organizationId,
      usedBytes,
    })),
  ).toEqual([{ organizationId: f.orgB, usedBytes: 20 }]);
  // B's thread that A settled stays, unsettled; B's own call goes on.
  expect(
    await f.db
      .select({ settledAt: messagingMessages.settledAt })
      .from(messagingMessages)
      .where(eq(messagingMessages.id, fixture.messages.settledInB.id)),
  ).toEqual([{ settledAt: null }]);
  expect(
    await f.db
      .select({ endedAt: meetingCalls.endedAt })
      .from(meetingCalls)
      .where(eq(meetingCalls.conversationId, fixture.conversations.hostedByB.id)),
  ).toEqual([{ endedAt: null }]);

  // People keep their accounts and sessions; their pointers to the organization are cleared.
  expect(
    await f.db
      .select({ id: user.id, lastOrganizationId: user.lastOrganizationId })
      .from(user)
      .orderBy(user.id),
  ).toEqual([
    { id: "alice", lastOrganizationId: null },
    { id: "bob", lastOrganizationId: null },
    { id: "outsider", lastOrganizationId: f.orgB },
  ]);
  expect(
    await f.db
      .select({ id: session.id, activeOrganizationId: session.activeOrganizationId })
      .from(session)
      .orderBy(session.id),
  ).toEqual([
    { id: "alice-session", activeOrganizationId: null },
    { id: "outsider-session", activeOrganizationId: f.orgB },
  ]);

  // Every stored object of the organization is listed, and recorded for cleanup if deletion fails.
  expect(result.objects.prefixes.sort()).toEqual(
    [
      `objects/organizations/${f.orgA}/`,
      `previews/objects/organizations/${f.orgA}/`,
      `temporary/organizations/${f.orgA}/`,
    ].sort(),
  );
  const expectedKeys = [
    fixture.files.logo.objectKey,
    fixture.files.fileA.objectKey,
    fixture.temporaryKey,
    ...fixture.pictureKeys,
  ];
  expect(result.objects.keys).toEqual(expect.arrayContaining(expectedKeys));
  expect(result.objects.keys).not.toContain(fixture.files.fileB.objectKey);
  expect(result.objects.keys).not.toContain(fixture.files.avatar.objectKey);
  const candidates = (await f.db.select().from(storageCandidates)).map((row) => row.objectKey);
  expect(candidates).toEqual(expect.arrayContaining(result.objects.keys));
  expect(candidates).not.toContain(fixture.files.fileB.objectKey);
  expect(candidates).not.toContain(fixture.files.avatar.objectKey);

  // Every relay credential and media session of the ended calls is returned for release.
  expect(result.media.providerSessionIds.sort()).toEqual(fixture.providerSessionIds.sort());
  expect(result.media.turnUsernames.sort()).toEqual(fixture.turnUsernames.sort());
});

test("ending the meetings first returns the media the purge will delete", async () => {
  const { fixture } = await purgeScenario();
  const { result: ended, statements } = await measureDatabaseWork(() =>
    endOrganizationMeetings(runtime().db, f.orgA),
  );
  // One readiness transaction, then three live calls claimed and reconciled.
  expect(statements).toBeLessThanOrEqual(55);
  expect(ended?.result.providerSessionIds.sort()).toEqual(fixture.providerSessionIds.sort());
  expect(ended?.result.turnUsernames.sort()).toEqual(fixture.turnUsernames.sort());
  // Every call A hosts or holds has ended, and none of A's people is still in a call.
  expect(
    await f.db
      .select({ id: meetingCalls.id })
      .from(meetingCalls)
      .where(
        and(
          isNull(meetingCalls.endedAt),
          or(eq(meetingCalls.organizationId, f.orgA), eq(meetingCalls.hostOrganizationId, f.orgA)),
        ),
      ),
  ).toEqual([]);
  expect(
    await f.db
      .select({ id: meetingEndpoints.id })
      .from(meetingEndpoints)
      .where(
        and(isNull(meetingEndpoints.endedAt), eq(meetingEndpoints.actorOrganizationId, f.orgA)),
      ),
  ).toEqual([]);
});

test("media attached during release survives the delete batch for retry", async () => {
  await organizationPurgeFixture(f);
  const error = await rejection(
    purgeOrganization(runtime().db, f.orgA, {
      releaseMedia: async () => {
        await f.db.execute(sql`UPDATE meeting_connections SET provider_session_id = 'new-session'
        WHERE provider_session_id = 'sfu-b-in-a'`);
      },
    }),
  );
  expect(error.message).toBe("Meeting media changed during organization purge.");
  const retried = await endOrganizationMeetings(runtime().db, f.orgA);
  expect(retried?.result.providerSessionIds).toContain("new-session");
});

test.each([0, -1, 0.5, NaN, Infinity])("rejects batch size %p before lookup", async (batchSize) => {
  const error = await rejection(purgeOrganization(runtime().db, "absent", { batchSize }));
  expect(error).toBeInstanceOf(RangeError);
});

test("retry recovers the partner hint after interruption during participant deletion", async () => {
  const { fixture } = await purgeScenario();
  await endOrganizationMeetings(runtime().db, f.orgA);
  const hint = {
    audience: realtimeKeys.conversation(fixture.conversations.hostedByB.id),
    domain: "messaging",
  };
  const interrupt = spyOn(RepositoryEffects.prototype, "hint").mockImplementation((change) => {
    if (change.domain === hint.domain && change.audience[1] === hint.audience[1])
      throw new Error("Interrupted before hint commit");
  });
  try {
    const error = await rejection(purgeOrganization(runtime().db, f.orgA));
    expect(error.message).toBe("Interrupted before hint commit");
  } finally {
    interrupt.mockRestore();
  }
  expect(
    await f.db.execute(sql`SELECT FROM messaging_participants
    WHERE conversation_id = ${fixture.conversations.hostedByB.id}
      AND organization_id = ${f.orgA}`),
  ).not.toHaveLength(0);
  const result = await purgeOrganization(runtime().db, f.orgA);
  expect(result.committed.flatMap((c) => c.outbox?.changes ?? [])).toContainEqual(
    expect.objectContaining(hint),
  );
});

test.each(purgeSteps.slice(1).map((_, index) => index + 1))(
  "a purge that stopped after step %i finishes on the next run",
  async (completed) => {
    const { expectPurged } = await purgeScenario();
    const run = {
      db: runtime().db,
      organizationId: f.orgA,
      // Small batches make every bounded delete take several rounds.
      batchSize: 2,
      result: {
        committed: [],
        media: { providerSessionIds: [], turnUsernames: [] },
        objects: { keys: [], prefixes: [] },
      },
    };
    for (const step of purgeSteps.slice(0, completed)) await step(run);

    await purgeOrganization(runtime().db, f.orgA, { batchSize: 2 });

    await expectPurged();
  },
);

test("purging an organization again finds nothing left to do", async () => {
  const { expectPurged } = await purgeScenario();
  await purgeOrganization(runtime().db, f.orgA);
  const again = await purgeOrganization(runtime().db, f.orgA);
  expect(again.committed).toEqual([]);
  expect(again.media).toEqual({ providerSessionIds: [], turnUsernames: [] });
  // Only the logo key is derived from the id alone; no row is left to name another object.
  expect(again.objects.keys).toEqual([pictureObjectKey("organization-logo", f.orgA)]);
  await expectPurged();
});
