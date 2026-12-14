import { actors } from "../../core/actors/schema";
import { userAgents } from "../../core/actors/user-agents.schema";
import { contactRepository } from "../../core/contacts/repository";
import { commit, RepositoryEffects } from "../../core/effects";
import { RepositoryContext } from "../../core/repository-context";
import { ownedAgent } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { contactApplicationRepository } from "../contacts/repository";
import { activityPage, listActivity, recordActivity } from "./activity";
import { entityActivity } from "./schema";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();
const ctx = (actorEntityId = f.alice, organizationId = f.orgA) =>
  new RepositoryContext(f.db, { organizationId, actorEntityId });
const listRecordActivity = async (
  context: RepositoryContext,
  entityId: string,
  options?: Parameters<typeof listActivity>[2],
) => activityPage(await listActivity(context, entityId, options));
const contact = (actorEntityId = f.alice, organizationId = f.orgA) =>
  contactRepository(ctx(actorEntityId, organizationId)).create({ displayName: "Customer" });

test("activity names the acting agent and avatar without exposing private work metadata", async () => {
  const agent = await ownedAgent(f, "alice", "Private strategy assistant");
  const target = await contact();
  await recordActivity(ctx(), { entityId: target.entityId, action: "created" });
  await recordActivity(ctx(agent.actorId), {
    entityId: target.entityId,
    action: "updated",
    changedFields: ["notes"],
  });
  const page = await listRecordActivity(ctx(f.bob), target.entityId);
  const actorViews = page.items.map((item) => item.actor);
  expect(actorViews).toContainEqual({ type: "human", displayName: "Alice", image: null });
  expect(actorViews).toContainEqual({
    type: "agent",
    displayName: "Private strategy assistant on behalf of Alice",
    image: null,
    avatar: "100000",
  });
  const serialized = JSON.stringify(page);
  for (const secret of [agent.agentId, agent.actorId, "userAgentId", "turn", "transcript"])
    expect(serialized).not.toContain(secret);
  const stored = await f.db
    .select()
    .from(entityActivity)
    .where(eq(entityActivity.actorEntityId, agent.actorId));
  expect(stored).toHaveLength(1);
  expect(stored[0]!.actorEntityId).toBe(agent.actorId);
});

test("activity distinguishes agents of the same owner by their own names and avatars", async () => {
  const first = await ownedAgent(f, "alice", "Research");
  const second = await ownedAgent(f, "alice", "Sales");
  await f.db
    .update(userAgents)
    .set({ avatarCode: "100001" })
    .where(eq(userAgents.id, second.agentId));
  const target = await contact();
  for (const agent of [first, second])
    await recordActivity(ctx(agent.actorId), { entityId: target.entityId, action: "updated" });
  const page = await listRecordActivity(ctx(f.bob), target.entityId);
  expect(page.items.map((item) => item.actor)).toEqual([
    {
      type: "agent",
      displayName: "Sales on behalf of Alice",
      image: null,
      avatar: "100001",
    },
    {
      type: "agent",
      displayName: "Research on behalf of Alice",
      image: null,
      avatar: "100000",
    },
  ]);
});

test("unreadable targets and related endpoints are denied without identifiers, names, or counts", async () => {
  const target = await f.forActor(f.alice).projects.create({ name: "Customer" });
  const hidden = await f.forActor(f.alice).projects.create({ name: "Hidden" });
  await f.db.delete(entityActivity);
  await recordActivity(ctx(), {
    entityId: target.entityId,
    action: "context_linked",
    relatedEntityId: hidden.entityId,
  });
  expect(await rejection(listRecordActivity(ctx(f.bob), target.entityId))).toMatchObject({
    name: "AccessDeniedError",
  });
  expect(
    await rejection(recordActivity(ctx(f.bob), { entityId: target.entityId, action: "updated" })),
  ).toMatchObject({ name: "AccessDeniedError" });
  await f
    .forActor(f.alice)
    .permissions.grant({ entityId: target.entityId, actorEntityId: f.bob, level: "view" });
  await f.db.delete(entityActivity).where(eq(entityActivity.action, "shared"));
  expect(await listRecordActivity(ctx(f.bob), target.entityId, { limit: 1 })).toEqual({
    items: [],
    nextCursor: null,
  });
  await f
    .forActor(f.alice)
    .permissions.grant({ entityId: hidden.entityId, actorEntityId: f.bob, level: "view" });
  expect((await listRecordActivity(ctx(f.bob), target.entityId)).items[0]!.relatedEntityId).toBe(
    hidden.entityId,
  );
  await f.forActor(f.alice).permissions.revoke({ entityId: hidden.entityId, actorEntityId: f.bob });
  expect(await listRecordActivity(ctx(f.bob), target.entityId)).toEqual({
    items: [],
    nextCursor: null,
  });
});

test("scope is trusted, actor spoofing is rejected, and disabled actors cannot write", async () => {
  const agent = await ownedAgent(f);
  const target = await contact();
  const spoofed = { entityId: target.entityId, action: "updated" as const, actorEntityId: f.bob };
  expect(await rejection(recordActivity(ctx(), spoofed))).toMatchObject({
    name: "ValidationError",
  });
  expect(
    await rejection(
      recordActivity(ctx(crypto.randomUUID()), { entityId: target.entityId, action: "updated" }),
    ),
  ).toMatchObject({ name: "AccessDeniedError" });
  await f.db.update(actors).set({ disabledAt: new Date() }).where(eq(actors.entityId, f.bob));
  expect(
    await rejection(recordActivity(ctx(f.bob), { entityId: target.entityId, action: "updated" })),
  ).toMatchObject({ name: "AccessDeniedError" });
  expect((await listRecordActivity(ctx(), target.entityId)).items).toHaveLength(0);
  await f.db
    .update(actors)
    .set({ disabledAt: new Date() })
    .where(eq(actors.entityId, agent.actorId));
  expect(
    await rejection(
      recordActivity(ctx(agent.actorId), { entityId: target.entityId, action: "updated" }),
    ),
  ).toMatchObject({ name: "AccessDeniedError" });
});

test("tenant and target-type constraints reject invalid root, actor, and related references", async () => {
  const target = await contact();
  const foreign = await contact(f.outsider, f.orgB);
  const valid = {
    organizationId: f.orgA,
    entityId: target.entityId,
    entityType: "contact" as const,
    actorEntityId: f.alice,
    action: "updated" as const,
  };
  for (const value of [
    { ...valid, entityId: foreign.entityId },
    { ...valid, actorEntityId: f.outsider },
    { ...valid, relatedEntityId: foreign.entityId },
    { ...valid, entityType: "company" as const },
  ]) {
    expect(await rejection(f.db.insert(entityActivity).values(value))).toMatchObject({
      cause: { code: "23503" },
    });
  }
  expect(
    await rejection(recordActivity(ctx(), { entityId: foreign.entityId, action: "updated" })),
  ).toMatchObject({ name: "AccessDeniedError" });
  expect((await listRecordActivity(ctx(), target.entityId)).items).toHaveLength(0);
});

test("a domain failure rolls back both changed data and its activity", async () => {
  const target = await contact();
  const foreign = await contact(f.outsider, f.orgB);
  expect(
    (
      await rejection(
        ctx().transaction(async (tx) => {
          await contactRepository(tx).update(target.entityId, { notes: "This must roll back" });
          await recordActivity(tx, {
            entityId: target.entityId,
            action: "updated",
            changedFields: ["notes"],
          });
          throw new Error("Later domain check failed");
        }),
      )
    ).message,
  ).toBe("Later domain check failed");
  expect((await contactRepository(ctx()).get(target.entityId)).notes).toBeNull();
  expect((await listRecordActivity(ctx(), target.entityId)).items).toHaveLength(0);
  expect(
    await rejection(
      ctx().transaction(async (tx) => {
        await contactRepository(tx).update(target.entityId, {
          notes: "Cross-organization attempt",
        });
        await recordActivity(tx, {
          entityId: target.entityId,
          action: "context_linked",
          relatedEntityId: foreign.entityId,
        });
      }),
    ),
  ).toMatchObject({ name: "AccessDeniedError" });
  expect((await contactRepository(ctx()).get(target.entityId)).notes).toBeNull();
});

test("contact updates record only changed field names and concurrent retries do not duplicate history", async () => {
  const repo = contactApplicationRepository(ctx());
  const target = await repo.createContact({ displayName: "Customer" });
  await Promise.all([
    repo.updateContact(target.entityId, { notes: "Sensitive note" }),
    repo.updateContact(target.entityId, { notes: "Sensitive note" }),
  ]);
  await repo.updateContact(target.entityId, { notes: "Sensitive note" });
  await repo.updateContact(target.entityId, {});
  const page = await listRecordActivity(ctx(), target.entityId);
  expect(page.items).toHaveLength(2);
  expect(page.items.filter((item) => item.action === "updated")).toMatchObject([
    { changedFields: ["notes"] },
  ]);
  expect(JSON.stringify(page)).not.toContain("Sensitive note");
  expect((await contactRepository(ctx()).get(target.entityId)).notes).toBe("Sensitive note");
  const badInput = {
    entityId: target.entityId,
    action: "updated" as const,
    changedFields: ["Sensitive note"],
  };
  // SAFETY: deliberately bypass the static check to test rejection at the runtime boundary.
  expect(
    await rejection(recordActivity(ctx(), badInput as Parameters<typeof recordActivity>[1])),
  ).toMatchObject({ name: "ValidationError" });
});

test("no-op contact updates omit activity and realtime hints without accepting unknown fields", async () => {
  const repo = contactApplicationRepository(ctx());
  const target = await repo.createContact({ displayName: "Customer" });
  for (const input of [
    {},
    { displayName: "Customer" },
    { displayName: "Customer", organizationId: f.orgB, notes: undefined },
  ]) {
    const committed = await commit(f.db, (tx) =>
      contactApplicationRepository(
        new RepositoryContext(tx, { organizationId: f.orgA, actorEntityId: f.alice }),
      ).updateContact(target.entityId, input),
    );
    expect(committed.result).toEqual(target);
    expect(committed.hints).toEqual([]);
  }
  const page = await listRecordActivity(ctx(), target.entityId);
  expect(page.items).toHaveLength(1);
  expect(page.items[0]!.action).toBe("created");
  expect(await contactRepository(ctx()).get(target.entityId)).toEqual(target);
});

test("contact application updates roll back data, activity and context hints together", async () => {
  const target = await contact();
  const effects = new RepositoryEffects();
  const context = new RepositoryContext(
    f.db,
    { organizationId: f.orgA, actorEntityId: f.alice },
    effects,
  );
  const failure = new Error("Abort contact update");
  expect(
    await rejection(
      context.transaction(async (tx) => {
        await contactApplicationRepository(tx).updateContact(target.entityId, {
          notes: "Must roll back",
        });
        throw failure;
      }),
    ),
  ).toBe(failure);
  expect((await contactRepository(ctx()).get(target.entityId)).notes).toBeNull();
  expect((await listRecordActivity(ctx(), target.entityId)).items).toHaveLength(0);
  expect(effects.committed(null).hints).toEqual([]);
});

test("pagination returns every event once even with tied timestamps and more than fifty events", async () => {
  const target = await contact();
  const tied = "2026-11-12T12:34:56.123456Z";
  await f.db.insert(entityActivity).values(
    Array.from({ length: 107 }, () => ({
      organizationId: f.orgA,
      entityId: target.entityId,
      entityType: "contact" as const,
      actorEntityId: f.alice,
      action: "updated" as const,
      createdAt: sql`${tied}::timestamptz`,
    })),
  );
  const first = await listRecordActivity(ctx(), target.entityId);
  expect(first.items).toHaveLength(50);
  expect(first.nextCursor).not.toBeNull();
  const second = await listRecordActivity(ctx(), target.entityId, { before: first.nextCursor! });
  const third = await listRecordActivity(ctx(), target.entityId, { before: second.nextCursor! });
  expect(second.items).toHaveLength(50);
  expect(third.items).toHaveLength(7);
  expect(third.nextCursor).toBeNull();
  const ids = [...first.items, ...second.items, ...third.items].map((item) => item.id);
  expect(new Set(ids).size).toBe(107);
  expect(ids).toEqual([...ids].sort((left, right) => right.localeCompare(left)));
  // The cursor keeps the microseconds that order the page.
  expect(first.nextCursor!.createdAt).toBe("2026-11-12T12:34:56.123456Z");
  expect(
    await rejection(
      listRecordActivity(ctx(), target.entityId, {
        before: { createdAt: "not-a-date", id: "not-an-id" },
      }),
    ),
  ).toMatchObject({ name: "ValidationError" });
  expect(await rejection(listRecordActivity(ctx(), target.entityId, { limit: 101 }))).toMatchObject(
    {
      name: "ValidationError",
    },
  );
});
