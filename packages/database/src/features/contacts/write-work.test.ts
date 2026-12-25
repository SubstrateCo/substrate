import { realtimeKeys, recordHint } from "@substrate/contracts/realtime";

import { workspaceContacts } from "../../core/contacts/workspace";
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
const { contacts, companies } = workspaceContacts(f.orgA);

test("contact update work budgets", async () => {
  const a = f.forActor(f.alice);
  const input = { displayName: "Buyer", notes: "Original" };
  const row = await a.contacts.createContact(input);
  const before = await version(row.entityId);
  const tuple = () =>
    f.db.execute(
      sql`select xmin::text, ctid::text from ${contacts} where entity_id = ${row.entityId}`,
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
    const work = await repos.transaction((tx) => tx.contacts.updateContact(row.entityId, fields));
    expect(tracked.queries.filter((q) => /^update /i.test(q)).length).toBeLessThanOrEqual(
      kind === "noop" ? 0 : 2,
    );
    expect(work.result).toMatchObject(fields);
    expect(tracked.queries.filter((q) => q.includes('"access_container"'))).toHaveLength(1);
    if (kind === "noop") {
      expect(work.hints).toEqual([]);
      expect(await version(row.entityId)).toEqual(before);
      expect(await tuple()).toEqual(profileBefore);
      expect(await a.activity.list(row.entityId)).toEqual(events);
    } else {
      expect(work.hints.filter((hint) => hint.domain === "records")).toEqual([
        recordHint(f.orgA, { entityId: row.entityId, entityType: "contact" }, [
          "detail",
          "activity",
          "related",
        ]),
      ]);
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
  test(`${kind} archive records each change once and does not rewrite repeats`, async () => {
    const owner = f.forActor(f.alice);
    const row =
      kind === "company"
        ? await owner.companies.createCompany({ name: "Customer" })
        : await owner.contacts.createContact({ displayName: "Buyer" });
    const archive = (archived: boolean) =>
      owner.transaction((tx) =>
        kind === "company"
          ? tx.companies.archiveCompany(row.entityId, archived)
          : tx.contacts.archive(row.entityId, archived),
      );
    for (const archived of [true, false]) {
      await f.db
        .update(entities)
        .set({ updatedAt: new Date("2020-01-01") })
        .where(eq(entities.entityId, row.entityId));
      const changed = await archive(archived);
      expect(changed.result).toEqual({ entityId: row.entityId });
      expect(changed.hints).toContainEqual({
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
      const repeated = await archive(archived);
      expect(repeated.hints).toEqual([]);
      expect(await version(row.entityId)).toEqual(before);
      expect(await owner.activity.list(row.entityId)).toEqual(events);
      expect(
        events.items.filter((event) => event.action === (archived ? "archived" : "restored")),
      ).toHaveLength(1);
    }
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
      sql`select xmin::text, ctid::text from ${companies} where entity_id = ${row.entityId}`,
    );
  const before = await version(row.entityId);
  const companyBefore = await tuple();
  const events = await owner.activity.list(row.entityId);
  const unchanged = await repos.transaction((tx) =>
    tx.companies.updateCompany(row.entityId, input),
  );
  expect(unchanged.result).toEqual(row);
  expect(unchanged.hints).toEqual([]);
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
  const unchanged = await repos.companies.updateCompany(company.result.entityId, input);
  expect(unchanged.hints).toEqual([]);
  expect(unchanged.outbox).toBeUndefined();
  expect(await db.select().from(realtimeOutbox)).toEqual(before);
  const contactUnchanged = await repos.contacts.updateContact(contact.result.entityId, {
    displayName: "Buyer",
  });
  expect(contactUnchanged.hints).toEqual([]);
  expect(contactUnchanged.outbox).toBeUndefined();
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
      const repeated = await archive(archived);
      expect(repeated.hints).toEqual([]);
      expect(repeated.outbox).toBeUndefined();
      expect(await db.select().from(realtimeOutbox)).toEqual(beforeRepeat);
    }
  }
});

test("contact and company creation reuse the created record for its activity", async () => {
  const repos = new ActorRepositories(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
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
  // No savepoint inside the caller's transaction, no second access read, plus 1 durable outbox insert.
  for (const { kind, statements } of created) expect(statements, kind).toBeLessThanOrEqual(7);
  for (const { entityId } of created)
    expect((await f.forActor(f.alice).activity.list(entityId)).items).toMatchObject([
      { action: "created", actor: { displayName: "Alice" } },
    ]);
});
