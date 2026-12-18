import { realtimeKeys } from "@substrate/contracts/realtime";

import { measureDatabaseWork } from "../../measurement";
import { ActorRepositories, createRepositories } from "../../repositories";
import { entities, realtimeOutbox } from "../../schema";
import { setupDatabase } from "../../testing/database/database";
import { recordQueries } from "../../testing/queries";
import { rejection } from "../../testing/rejection";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";

const f = setupDatabase();

test("contact update work budgets", async () => {
  const a = f.forActor(f.alice);
  const input = { displayName: "Buyer", notes: "Original" };
  const row = await a.contacts.createContact(input);
  const before = await version(row.entityId);
  const tuple = () =>
    f.db.execute(
      sql`select xmin::text, ctid::text from contacts where entity_id = ${row.entityId}`,
    );
  const profileBefore = await tuple();
  const events = await a.activity.list(row.entityId);
  const tracked = recordQueries();
  const repos = new ActorRepositories(tracked.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
  });
  for (const [kind, fields] of [
    ["noop", input],
    ["changed", { displayName: "Renamed", notes: "Changed" }],
  ] as const) {
    tracked.queries.length = 0;
    const work = await measureDatabaseWork(() =>
      repos.transaction((tx) => tx.contacts.updateContact(row.entityId, fields)),
    );
    // Real changes emit hints and now durably write 1 realtime_outbox row in the transaction.
    expect(work.statements).toBe(kind === "noop" ? 4 : 9);
    expect(tracked.queries.filter((q) => /^update /i.test(q))).toHaveLength(
      kind === "noop" ? 0 : 2,
    );
    expect(work.result.result).toMatchObject(fields);
    if (kind === "noop") {
      expect(work.result.hints).toEqual([]);
      expect(await version(row.entityId)).toEqual(before);
      expect(await tuple()).toEqual(profileBefore);
      expect(await a.activity.list(row.entityId)).toEqual(events);
    }
  }
  expect((await a.activity.list(row.entityId)).items[0]).toMatchObject({
    action: "updated",
    changedFields: ["displayName", "notes"],
  });
  expect(
    await rejection(f.forActor(f.outsider, f.orgB).contacts.updateContact(row.entityId, input)),
  ).toMatchObject({ name: "AccessDeniedError" });
  await a.contacts.archive(row.entityId, true);
  expect(
    await rejection(
      a.contacts.updateContact(row.entityId, { displayName: "Renamed", notes: "Changed" }),
    ),
  ).toMatchObject({ name: "ValidationError" });
});

test("contact updates normalize fields and roll back profile, header, and activity together", async () => {
  const a = f.forActor(f.alice);
  const row = await a.contacts.createContact({ displayName: "Buyer", notes: "Original" });
  const events = await a.activity.list(row.entityId);
  expect(
    await rejection(
      a.transaction(async (tx) => {
        const updated = await tx.contacts.updateContact(row.entityId, {
          displayName: " Renamed ",
          notes: "Changed",
        });
        expect(updated.displayName).toBe("Renamed");
        throw new Error("abort");
      }),
    ),
  ).toMatchObject({ message: "abort" });
  expect(await a.contacts.get(row.entityId)).toEqual(row);
  expect(await a.activity.list(row.entityId)).toEqual(events);
});

async function version(entityId: string) {
  return f.db.execute(sql`select xmin::text, ctid::text, updated_at, archived_at
    from entities where entity_id = ${entityId}`);
}

for (const kind of ["company", "contact"] as const) {
  test(`${kind} archive writes once on change and does not rewrite repeats`, async () => {
    const owner = f.forActor(f.alice);
    const row =
      kind === "company"
        ? await owner.companies.createCompany({ name: "Customer" })
        : await owner.contacts.createContact({ displayName: "Buyer" });
    const tracked = recordQueries();
    const repos = new ActorRepositories(tracked.db, {
      organizationId: f.orgA,
      actorEntityId: f.alice,
    });
    const archive = (archived: boolean) =>
      repos.transaction((tx) =>
        kind === "company"
          ? tx.companies.archiveCompany(row.entityId, archived)
          : tx.contacts.archive(row.entityId, archived),
      );
    const counts: { statements: number; updates: number }[] = [];
    for (const archived of [true, false]) {
      await f.db
        .update(entities)
        .set({ updatedAt: new Date("2020-01-01") })
        .where(eq(entities.entityId, row.entityId));
      tracked.queries.length = 0;
      const changed = await measureDatabaseWork(() => archive(archived));
      counts.push({
        statements: changed.statements,
        updates: tracked.queries.filter((query) => /^update "entities"/i.test(query)).length,
      });
      expect(changed.result.result).toEqual({ entityId: row.entityId });
      expect(changed.result.hints).toContainEqual({
        audience: realtimeKeys.entity(f.orgA, row.entityId),
        domain: "records",
        entityId: row.entityId,
        entityType: kind,
        location: null,
        aspects: ["detail", "activity", "related"],
      });
      const [header] = await f.db
        .select()
        .from(entities)
        .where(eq(entities.entityId, row.entityId));
      expect(header!.updatedAt.getTime()).toBeGreaterThan(new Date("2020-01-01").getTime());
      expect(header!.archivedAt !== null).toBe(archived);
      expect(header!.archivedByActorEntityId).toBe(archived ? f.alice : null);
      const before = await version(row.entityId);
      const events = await owner.activity.list(row.entityId);
      tracked.queries.length = 0;
      const repeated = await measureDatabaseWork(() => archive(archived));
      counts.push({
        statements: repeated.statements,
        updates: tracked.queries.filter((query) => /^update "entities"/i.test(query)).length,
      });
      expect(repeated.result.hints).toEqual([]);
      expect(await version(row.entityId)).toEqual(before);
      expect(await owner.activity.list(row.entityId)).toEqual(events);
      expect(
        events.items.filter((event) => event.action === (archived ? "archived" : "restored")),
      ).toHaveLength(1);
    }
    expect(counts.map((count) => count.updates)).toEqual([1, 1, 1, 1]);
    expect(counts.map((count) => count.statements)).toEqual([7, 4, 7, 4]);
    const outsider = f.forActor(f.outsider, f.orgB);
    expect(
      await rejection(
        kind === "company"
          ? outsider.companies.archiveCompany(row.entityId, true)
          : outsider.contacts.archive(row.entityId, true),
      ),
    ).toMatchObject({ name: "AccessDeniedError" });
  });
}

test("unchanged company update preserves tuples and activity without hints", async () => {
  const owner = f.forActor(f.alice);
  const input = {
    name: "Customer",
    website: "https://example.com",
    domain: "example.com",
    summary: "Buyer",
  };
  const row = await owner.companies.createCompany(input);
  const tracked = recordQueries();
  const repos = new ActorRepositories(tracked.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
  });
  const tuple = () =>
    f.db.execute(
      sql`select xmin::text, ctid::text from companies where entity_id = ${row.entityId}`,
    );
  const before = await version(row.entityId);
  const companyBefore = await tuple();
  const events = await owner.activity.list(row.entityId);
  const measured = await measureDatabaseWork(() =>
    repos.transaction((tx) => tx.companies.updateCompany(row.entityId, input)),
  );
  expect(measured.statements).toBe(4);
  expect(measured.result.result).toEqual(row);
  expect(measured.result.hints).toEqual([]);
  expect(await version(row.entityId)).toEqual(before);
  expect(await tuple()).toEqual(companyBefore);
  expect(await owner.activity.list(row.entityId)).toEqual(events);
  expect(tracked.queries.filter((query) => /^update /i.test(query))).toEqual([]);
  expect(
    await rejection(f.forActor(f.outsider, f.orgB).companies.updateCompany(row.entityId, input)),
  ).toMatchObject({ name: "AccessDeniedError" });

  await f.db
    .update(entities)
    .set({ updatedAt: new Date("2020-01-01") })
    .where(eq(entities.entityId, row.entityId));
  expect(
    await owner.companies.updateCompany(row.entityId, { ...input, summary: "Changed" }),
  ).toMatchObject({ ...input, summary: "Changed" });
  const [header] = await f.db.select().from(entities).where(eq(entities.entityId, row.entityId));
  expect(header!.updatedAt.getTime()).toBeGreaterThan(new Date("2020-01-01").getTime());
  expect((await owner.activity.list(row.entityId)).items[0]).toMatchObject({
    action: "updated",
    changedFields: ["summary"],
  });
  await owner.companies.archiveCompany(row.entityId, true);
  expect(
    await rejection(owner.companies.updateCompany(row.entityId, { ...input, summary: "Changed" })),
  ).toMatchObject({ name: "ValidationError" });
});

test("committed no-op company, contact, and archive writes publish no hints or outbox rows", async () => {
  await f.verifyEmails();
  const db = drizzle(f.db.$client);
  const repos = await createRepositories(db).forSession({
    userId: "alice",
    organizationId: f.orgA,
  });
  const input = { name: "Customer" };
  const company = await repos.companies.createCompany(input);
  const contact = await repos.contacts.createContact({ displayName: "Buyer" });
  const before = await db.select().from(realtimeOutbox);
  expect(before.length).toBeGreaterThan(0);
  const unchanged = await measureDatabaseWork(() =>
    repos.companies.updateCompany(company.result.entityId, input),
  );
  expect(unchanged.statements).toBe(5);
  expect(unchanged.result.hints).toEqual([]);
  expect(unchanged.result.outbox).toBeUndefined();
  expect(await db.select().from(realtimeOutbox)).toEqual(before);
  const contactUnchanged = await measureDatabaseWork(() =>
    repos.contacts.updateContact(contact.result.entityId, { displayName: "Buyer" }),
  );
  expect(contactUnchanged.result.hints).toEqual([]);
  expect(contactUnchanged.result.outbox).toBeUndefined();
  expect(await db.select().from(realtimeOutbox)).toEqual(before);
  for (const kind of ["company", "contact"] as const) {
    const archive = (archived: boolean) =>
      kind === "company"
        ? repos.companies.archiveCompany(company.result.entityId, archived)
        : repos.contacts.archive(contact.result.entityId, archived);
    for (const archived of [true, false]) {
      const changed = await archive(archived);
      expect(changed.hints.length).toBeGreaterThan(0);
      expect(changed.outbox).toBeDefined();
      const beforeRepeat = await db.select().from(realtimeOutbox);
      const repeated = await measureDatabaseWork(() => archive(archived));
      expect(repeated.statements).toBe(5);
      expect(repeated.result.hints).toEqual([]);
      expect(repeated.result.outbox).toBeUndefined();
      expect(await db.select().from(realtimeOutbox)).toEqual(beforeRepeat);
    }
  }
});

test("contact, company and deal creation reuse the created record for its activity", async () => {
  const repos = new ActorRepositories(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const [stage] = await f.forActor(f.alice).crm.ensurePipeline();
  const created: { kind: string; statements: number; entityId: string }[] = [];
  const measure = async (kind: string, create: () => Promise<{ result: { entityId: string } }>) => {
    const work = await measureDatabaseWork(create);
    created.push({ kind, statements: work.statements, entityId: work.result.result.entityId });
  };
  await measure("contact", () =>
    repos.transaction((tx) => tx.contacts.createContact({ displayName: "Buyer" })),
  );
  await measure("company", () =>
    repos.transaction((tx) => tx.companies.createCompany({ name: "Customer" })),
  );
  await measure("deal", () =>
    repos.transaction((tx) =>
      tx.crm.createDeal({
        title: "Renewal",
        stageId: stage!.id,
        contactEntityIds: [created[0]!.entityId],
      }),
    ),
  );
  // No savepoint inside the caller's transaction, no second access read, plus 1 durable outbox insert.
  expect(created.map(({ kind, statements }) => [kind, statements])).toEqual([
    ["contact", 7],
    ["company", 7],
    ["deal", 13],
  ]);
  for (const { entityId } of created)
    expect((await f.forActor(f.alice).activity.list(entityId)).items).toMatchObject([
      { action: "created", actor: { displayName: "Alice" } },
    ]);
});
