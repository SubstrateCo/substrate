import { RepositoryContext } from "../../core/repository-context";
import { ActorRepositories } from "../../repositories";
import { setupDatabase } from "../../testing/database/database";
import { recordQueries } from "../../testing/queries";
import { rejection } from "../../testing/rejection";
import { recordActivities } from "../activity/activity";
import { entityActivity } from "../activity/schema";
import { expect, test } from "bun:test";
import { inArray } from "drizzle-orm";

const f = setupDatabase();

test("Contact activities record many rows with one access lookup and one insert", async () => {
  const a = f.forActor(f.alice);
  const contact = await a.contacts.createContact({ displayName: "Buyer" });
  const account = await a.companies.createCompany({ name: "Customer" });
  const tracked = recordQueries();
  const ctx = new RepositoryContext(tracked.db, { organizationId: f.orgA, actorEntityId: f.alice });
  expect(await recordActivities(ctx, [])).toEqual([]);
  expect(tracked.queries).toEqual([]);
  await recordActivities(ctx, [{ entityId: contact.entityId, action: "updated" }]);
  const singleCount = tracked.queries.length;
  tracked.queries.length = 0;
  const written = await recordActivities(ctx, [
    {
      entityId: contact.entityId,
      action: "context_linked",
      changedFields: ["title", "affiliation", "title"],
      relatedEntityId: account.entityId,
    },
    { entityId: account.entityId, action: "context_linked", relatedEntityId: contact.entityId },
    { entityId: account.entityId, action: "updated", changedFields: ["name"] },
  ]);
  expect(singleCount).toBe(2);
  expect(tracked.queries.length).toBe(singleCount);
  const rows = await f.db
    .select()
    .from(entityActivity)
    .where(
      inArray(
        entityActivity.id,
        written.map((row) => row.id),
      ),
    );
  const byId = new Map(rows.map((row) => [row.id, row]));
  expect(written.map((row) => byId.get(row.id))).toMatchObject([
    {
      entityId: contact.entityId,
      entityType: "contact",
      actorEntityId: f.alice,
      action: "context_linked",
      changedFields: ["affiliation", "title"],
      relatedEntityId: account.entityId,
    },
    {
      entityId: account.entityId,
      entityType: "company",
      action: "context_linked",
      changedFields: [],
      relatedEntityId: contact.entityId,
    },
    { entityId: account.entityId, entityType: "company", action: "updated", relatedEntityId: null },
  ]);
  const hidden = await a.projects.create({ name: "Hidden" });
  const bob = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.bob });
  const count = async () => (await f.db.select().from(entityActivity)).length;
  const total = await count();
  for (const inputs of [
    [{ entityId: crypto.randomUUID(), action: "updated" as const }],
    [
      {
        entityId: contact.entityId,
        action: "context_linked" as const,
        relatedEntityId: crypto.randomUUID(),
      },
    ],
    [
      { entityId: contact.entityId, action: "updated" as const },
      { entityId: hidden.entityId, action: "updated" as const },
    ],
    [
      { entityId: contact.entityId, action: "updated" as const },
      {
        entityId: account.entityId,
        action: "context_linked" as const,
        relatedEntityId: hidden.entityId,
      },
    ],
  ])
    expect(await rejection(recordActivities(bob, inputs))).toMatchObject({
      name: "AccessDeniedError",
    });
  expect(await count()).toBe(total);
  await recordActivities(bob, [
    { entityId: contact.entityId, action: "updated" },
    { entityId: account.entityId, action: "context_linked", relatedEntityId: contact.entityId },
  ]);
  expect(await count()).toBe(total + 2);
});

test("affiliation changes write paired activity in one insert", async () => {
  const a = f.forActor(f.alice);
  const contact = await a.contacts.createContact({ displayName: "Buyer" });
  const account = await a.companies.createCompany({ name: "Customer" });
  const tracked = recordQueries();
  const repos = new ActorRepositories(tracked.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
  });
  const inserts = () =>
    tracked.queries.filter((query) => query.startsWith('insert into "entity_activity"')).length;
  await repos.contacts.setAffiliation({
    contactEntityId: contact.entityId,
    companyEntityId: account.entityId,
    title: "Buyer",
    isPrimary: true,
  });
  expect(inserts()).toBe(1);
  tracked.queries.length = 0;
  await repos.contacts.removeAffiliation(contact.entityId, account.entityId);
  expect(inserts()).toBe(1);
  const pairs = async (entityId: string) =>
    (await a.activity.list(entityId)).items.map((item) => [item.action, item.relatedEntityId]);
  expect(await pairs(contact.entityId)).toEqual([
    ["context_unlinked", account.entityId],
    ["context_linked", account.entityId],
    ["created", undefined],
  ]);
  expect(await pairs(account.entityId)).toEqual([
    ["context_unlinked", contact.entityId],
    ["context_linked", contact.entityId],
    ["created", undefined],
  ]);
});
