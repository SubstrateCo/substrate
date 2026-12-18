import { AccessDeniedError } from "../../errors";
import { actors, entities, member, userAgents } from "../../schema";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { workspaceContext } from "../session/workspace";
import { activeActorCondition } from "./access";
import { createActor, ensureHumanActor } from "./provisioning/provisioning";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();

const external = (organizationId: string) => ({
  kind: "external" as const,
  provider: "muse" as const,
  userId: "alice",
  organizationId,
  name: "Muse",
  instructions: "",
  avatarCode: "100000",
});

/** An external agent with its actor: the ordinary agent actor of its `user_agents` row. */
async function connected(organizationId = f.orgA) {
  const [assistant] = await f.db.insert(userAgents).values(external(organizationId)).returning();
  const actor = await createActor(f.db, {
    organizationId,
    type: "agent",
    userAgentId: assistant!.id,
  });
  return { assistant: assistant!, actor };
}

const workspace = (actorEntityId: string, organizationId = f.orgA, userId = "alice") =>
  workspaceContext(f.db, { userId, organizationId, actorEntityId });

async function isActive(actorEntityId: string) {
  const rows = await f.db
    .select({ id: actors.entityId })
    .from(actors)
    .where(and(eq(actors.entityId, actorEntityId), activeActorCondition()));
  return rows.length === 1;
}

test("an external agent's actor reads with its owner's access and no more", async () => {
  await f.verifyEmails();
  await f.db.update(member).set({ role: "member" }).where(eq(member.userId, "alice"));
  const { actor } = await connected();
  const own = await f.forActor(f.alice).projects.create({ name: "Own" });
  const other = await f.forActor(f.bob).projects.create({ name: "Other" });
  const resolved = await workspace(actor.entityId);
  expect(resolved.actor).toEqual({ entityId: actor.entityId, name: "Muse", type: "agent" });
  expect((await resolved.context.requireAccess(own.entityId, "view")).level).toBe("owner");
  expect(await rejection(resolved.context.requireAccess(other.entityId, "view"))).toBeInstanceOf(
    AccessDeniedError,
  );
  // Another member cannot act as alice's assistant.
  expect(await rejection(workspace(actor.entityId, f.orgA, "bob"))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("disabling or removing the external agent, or the owner leaving, makes its actor inactive", async () => {
  await f.verifyEmails();
  const { assistant, actor } = await connected();
  const changes = [
    [{ enabled: false }, { enabled: true }],
    [{ deletedAt: new Date() }, { deletedAt: null }],
  ] as const;
  for (const [change, undo] of changes) {
    await f.db.update(userAgents).set(change).where(eq(userAgents.id, assistant.id));
    expect(await isActive(actor.entityId)).toBe(false);
    expect(await rejection(workspace(actor.entityId))).toBeInstanceOf(AccessDeniedError);
    await f.db.update(userAgents).set(undo).where(eq(userAgents.id, assistant.id));
    expect(await isActive(actor.entityId)).toBe(true);
  }
  await f.db.update(entities).set({ deletedAt: new Date() }).where(eq(entities.entityId, f.alice));
  expect(await isActive(actor.entityId)).toBe(false);
  await f.db.update(entities).set({ deletedAt: null }).where(eq(entities.entityId, f.alice));
  await f.db.delete(member).where(eq(member.id, "alice-a"));
  expect(await isActive(actor.entityId)).toBe(false);
  expect(await rejection(workspace(actor.entityId))).toBeInstanceOf(AccessDeniedError);
});

test("an external agent of one organization does not resolve in another", async () => {
  await f.verifyEmails();
  await f.db.insert(member).values({ id: "alice-b", organizationId: f.orgB, userId: "alice" });
  await ensureHumanActor(f.db, { organizationId: f.orgB, userId: "alice" });
  const { assistant, actor } = await connected();
  expect(await rejection(workspace(actor.entityId, f.orgB))).toBeInstanceOf(AccessDeniedError);
  // An actor in the other organization for the same agent is never active.
  const foreign = await createActor(f.db, {
    organizationId: f.orgB,
    type: "agent",
    userAgentId: assistant.id,
  });
  expect(await isActive(foreign.entityId)).toBe(false);
  expect(await rejection(workspace(foreign.entityId, f.orgB))).toBeInstanceOf(AccessDeniedError);
});

test("the database keeps each kind's columns: a harness for harness agents, a provider and nothing of a desktop for external ones", async () => {
  const refused = async (values: Partial<typeof userAgents.$inferInsert>) =>
    rejection(
      f.db
        .insert(userAgents)
        .values({ ...external(f.orgA), ...values })
        .execute(),
    );
  for (const values of [
    { provider: null },
    { harness: "claude" as const },
    { model: "opus" },
    { memoryModel: "haiku" },
    { kind: "harness" as const },
    { kind: "harness" as const, harness: "claude" as const },
  ])
    expect(await refused(values)).toMatchObject({ cause: { code: "23514" } });
  const { assistant } = await connected();
  expect(assistant).toMatchObject({ kind: "external", harness: null, homeDeviceId: null });
  // A row without a kind is a harness agent, as every agent was before.
  const [agent] = await f.db
    .insert(userAgents)
    .values({
      userId: "alice",
      organizationId: f.orgA,
      name: "Research",
      instructions: "",
      avatarCode: "100000",
      harness: "claude",
    })
    .returning();
  expect(agent).toMatchObject({ kind: "harness", provider: null });
});
