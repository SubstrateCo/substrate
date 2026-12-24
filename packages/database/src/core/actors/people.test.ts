import { AccessDeniedError, ValidationError } from "../../errors";
import { ownedAgent } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { connectOrganizations } from "../../testing/messaging";
import { rejection } from "../../testing/rejection";
import { user } from "../authentication/schema";
import { entities } from "../entities/schema";
import { member } from "../organizations/schema";
import { RepositoryContext } from "../repository-context";
import { searchRelationPeople } from "./people";
import { createActor } from "./provisioning/provisioning";
import { actors } from "./schema";
import { userAgents } from "./user-agents.schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const viewer = (actorEntityId = f.bob) =>
  RepositoryContext.forRead(f.db, { organizationId: f.orgA, actorEntityId });

test("People search returns only workspace actor IDs and names, with literal name matching", async () => {
  await connectOrganizations(f.db, f.orgA, f.orgB);
  const search = (query: string) => searchRelationPeople(viewer(), { query, limit: 10 });
  expect(await search("")).toEqual([
    { entityId: f.alice, title: "Alice" },
    { entityId: f.bob, title: "Bob" },
  ]);
  expect(await search(" LiC ")).toEqual([{ entityId: f.alice, title: "Alice" }]);
  for (const query of ["example.com", "alice@example.com", "A%", "A_i", "Outsider"])
    expect(await search(query)).toEqual([]);
  expect(
    await rejection(searchRelationPeople(viewer(f.outsider), { query: "", limit: 1 })),
  ).toBeInstanceOf(AccessDeniedError);
});

test("People search filters inactive members before the limit and rechecks a stale viewer", async () => {
  const ctx = viewer();
  const first = () => searchRelationPeople(ctx, { query: "", limit: 1 });
  const bob = [{ entityId: f.bob, title: "Bob" }];
  await f.db.update(actors).set({ disabledAt: new Date() }).where(eq(actors.entityId, f.alice));
  expect(await first()).toEqual(bob);
  expect(
    await rejection(searchRelationPeople(viewer(f.alice), { query: "", limit: 1 })),
  ).toBeInstanceOf(AccessDeniedError);
  await f.db.update(actors).set({ disabledAt: null }).where(eq(actors.entityId, f.alice));
  await f.db.update(entities).set({ deletedAt: new Date() }).where(eq(entities.entityId, f.alice));
  expect(await first()).toEqual(bob);
  await f.db.update(entities).set({ deletedAt: null }).where(eq(entities.entityId, f.alice));
  await f.db.delete(member).where(eq(member.id, "alice-a"));
  expect(await first()).toEqual(bob);
  await f.db.delete(member).where(eq(member.id, "bob-a"));
  expect(await rejection(first())).toBeInstanceOf(AccessDeniedError);
});

test("People search limits duplicate names deterministically and rejects invalid limits", async () => {
  await f.db.update(user).set({ name: "Same" });
  const search = (limit: number) => searchRelationPeople(viewer(), { query: "same", limit });
  expect(await search(1)).toEqual([{ entityId: [f.alice, f.bob].sort()[0]!, title: "Same" }]);
  for (const limit of [0, -1, 51, 1.5, NaN])
    expect(await rejection(search(limit))).toBeInstanceOf(ValidationError);
});

test("People search excludes agents and external assistants as candidates and callers", async () => {
  const agent = await ownedAgent(f, "alice", "Aardvark");
  const [assistant] = await f.db
    .insert(userAgents)
    .values({
      kind: "external",
      provider: "muse",
      userId: "alice",
      organizationId: f.orgA,
      name: "Abacus",
      instructions: "",
      avatarCode: "100000",
    })
    .returning();
  const external = await createActor(f.db, {
    organizationId: f.orgA,
    type: "agent",
    userAgentId: assistant!.id,
  });
  const input = { query: "a", limit: 10 };
  expect(await searchRelationPeople(viewer(f.alice), input)).toEqual([
    { entityId: f.alice, title: "Alice" },
  ]);
  for (const actorId of [agent.actorId, external.entityId])
    expect(await rejection(searchRelationPeople(viewer(actorId), input))).toBeInstanceOf(
      AccessDeniedError,
    );
});
