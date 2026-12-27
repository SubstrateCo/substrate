import { AccessDeniedError } from "../../../errors";
import { actors, entities, member, userAgents } from "../../../schema";
import { insertAgentActor } from "../../../testing/agent-work/agents";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { workspaceContext } from "../../session/workspace";
import { ownedAgentActors, userAgentActor } from "./provisioning";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const input = { organizationId: "org-a", userId: "alice" };

async function profiles(count: number, organizationId = input.organizationId) {
  const agents = await f.db
    .insert(userAgents)
    .values(
      Array.from({ length: count }, (_, i) => ({
        userId: "alice",
        organizationId,
        name: `Assistant ${count}-${i}`,
        instructions: "Help",
        avatarCode: "100000",
        harness: "opencode" as const,
      })),
    )
    .returning();
  for (const agent of agents)
    await insertAgentActor(f.db, { organizationId, userAgentId: agent.id });
  return agents;
}

test("owned agent actors read in one statement and never write", async () => {
  const counts = [];
  for (const count of [1, 7]) {
    await profiles(count);
    const { db, queries } = recordQueries();
    expect(await ownedAgentActors(db, input)).toHaveLength(count === 1 ? 1 : 8);
    counts.push(queries.length);
    expect(queries.filter((query) => !/^select\b/i.test(query))).toEqual([]);
  }
  expect(counts).toEqual([1, 1]);
});

test("owned agent actors follow the owner and agent lifecycle without replacing inactive identities", async () => {
  const [active, disabled, deleted, restored] = await profiles(4);
  const existing = await userAgentActor(f.db, { ...input, userAgentId: restored!.id });
  await f.db
    .update(actors)
    .set({ disabledAt: new Date() })
    .where(eq(actors.entityId, existing.entityId));
  await f.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, existing.entityId));
  await f.db.update(userAgents).set({ enabled: false }).where(eq(userAgents.id, disabled!.id));
  await f.db
    .update(userAgents)
    .set({ deletedAt: new Date() })
    .where(eq(userAgents.id, deleted!.id));
  const [bobs] = await f.db
    .insert(userAgents)
    .values({
      userId: "bob",
      organizationId: f.orgA,
      name: "Bob's",
      instructions: "Help",
      avatarCode: "100000",
      harness: "opencode",
    })
    .returning();
  await insertAgentActor(f.db, { organizationId: f.orgA, userAgentId: bobs!.id });
  const result = await ownedAgentActors(f.db, input);
  expect(new Set(result.map((actor) => actor.userAgentId))).toEqual(
    new Set([active!.id, restored!.id]),
  );
  expect(result.find((actor) => actor.userAgentId === restored!.id)).toEqual({
    ...existing,
    disabledAt: expect.any(Date),
  });
  await f.db.update(userAgents).set({ enabled: true }).where(eq(userAgents.id, disabled!.id));
  await f.db.update(userAgents).set({ deletedAt: null }).where(eq(userAgents.id, deleted!.id));
  expect(await ownedAgentActors(f.db, input)).toHaveLength(4);
  expect(await f.db.select().from(actors).where(eq(actors.userAgentId, restored!.id))).toHaveLength(
    1,
  );
});

test("owned agent actors list only the agents of the requested workspace", async () => {
  const here = await profiles(2);
  await f.db.insert(member).values({ id: "alice-b", organizationId: f.orgB, userId: "alice" });
  const [elsewhere] = await profiles(1, f.orgB);
  const other = await ownedAgentActors(f.db, { ...input, organizationId: f.orgB });
  expect(other.map(({ organizationId, userAgentId }) => ({ organizationId, userAgentId }))).toEqual(
    [{ organizationId: f.orgB, userAgentId: elsewhere!.id }],
  );
  expect(new Set((await ownedAgentActors(f.db, input)).map((actor) => actor.userAgentId))).toEqual(
    new Set(here.map((agent) => agent.id)),
  );
  expect(
    await rejection(userAgentActor(f.db, { ...input, userAgentId: elsewhere!.id })),
  ).toBeInstanceOf(AccessDeniedError);
});

test("existing agent and human actors resolve in one statement that checks membership", async () => {
  const [agent] = await profiles(1);
  const created = await userAgentActor(f.db, { ...input, userAgentId: agent!.id });
  const { db, queries } = recordQueries();
  expect(await userAgentActor(db, { ...input, userAgentId: agent!.id })).toEqual(created);
  expect(queries).toHaveLength(1);
  queries.length = 0;
  expect((await workspaceContext(db, input)).actor.entityId).toBe(f.alice);
  expect(queries).toHaveLength(1);
  await f.db.update(userAgents).set({ enabled: false }).where(eq(userAgents.id, agent!.id));
  expect(
    await rejection(userAgentActor(f.db, { ...input, userAgentId: agent!.id })),
  ).toBeInstanceOf(AccessDeniedError);
  await f.db.update(userAgents).set({ enabled: true }).where(eq(userAgents.id, agent!.id));
  await f.db.delete(member).where(eq(member.id, "alice-a"));
  expect(
    await rejection(userAgentActor(f.db, { ...input, userAgentId: agent!.id })),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(workspaceContext(f.db, input))).toBeInstanceOf(AccessDeniedError);
});

test("membership loss denies owners with and without agents", async () => {
  expect(await ownedAgentActors(f.db, input)).toEqual([]);
  expect(await rejection(ownedAgentActors(f.db, { ...input, userId: "outsider" }))).toBeInstanceOf(
    AccessDeniedError,
  );
  await profiles(2);
  expect(await ownedAgentActors(f.db, input)).toHaveLength(2);
  await f.db.delete(member).where(eq(member.id, "alice-a"));
  expect(await rejection(ownedAgentActors(f.db, input))).toBeInstanceOf(AccessDeniedError);
});
