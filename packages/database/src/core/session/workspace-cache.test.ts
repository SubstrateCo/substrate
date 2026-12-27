import { AccessDeniedError } from "../../errors";
import { createRepositories } from "../../repositories";
import { setupDatabase } from "../../testing/database/database";
import { recordQueries } from "../../testing/queries";
import { rejection } from "../../testing/rejection";
import { member } from "../organizations/schema";
import { createWorkspaceCache } from "./workspace-cache";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const alice = () => ({ userId: "alice", organizationId: f.orgA });

test("forgetting one user keeps unrelated warm workspaces", async () => {
  const { db, queries } = recordQueries();
  const repositories = createRepositories(db, { workspaceCacheMs: 5000 });
  const identities = [
    alice(),
    { userId: "bob", organizationId: f.orgA },
    { userId: "outsider", organizationId: f.orgB },
  ];
  for (const identity of identities) await repositories.forSession(identity);
  repositories.forgetWorkspaces({ userId: "alice" });
  queries.length = 0;
  for (const identity of identities) await repositories.forSession(identity);
  expect(queries).toHaveLength(1);
});

test("forgetting one organization keeps other organizations warm and enforces revocation", async () => {
  const { db, queries } = recordQueries();
  const repositories = createRepositories(db, { workspaceCacheMs: 5000 });
  const bob = { userId: "bob", organizationId: f.orgA };
  const outsider = { userId: "outsider", organizationId: f.orgB };
  for (const identity of [alice(), bob, outsider]) await repositories.forSession(identity);
  await f.db.delete(member).where(eq(member.id, "alice-a"));
  repositories.forgetWorkspaces({ organizationId: f.orgA });
  queries.length = 0;
  expect(await rejection(repositories.forSession(alice()))).toBeInstanceOf(AccessDeniedError);
  await repositories.forSession(bob);
  await repositories.forSession(outsider);
  expect(queries).toHaveLength(2);
  repositories.forgetWorkspaces();
  queries.length = 0;
  await repositories.forSession(bob);
  await repositories.forSession(outsider);
  expect(queries).toHaveLength(2);
});

test("a warm workspace reuses its built repositories until it is forgotten, and never another person's", async () => {
  const repositories = createRepositories(f.db, { workspaceCacheMs: 5000 });
  const first = await repositories.forSession(alice());
  expect(await repositories.forSession(alice())).toBe(first);
  expect(await repositories.forSession({ userId: "bob", organizationId: f.orgA })).not.toBe(first);
  repositories.forgetWorkspaces({ userId: "alice" });
  const rebuilt = await repositories.forSession(alice());
  expect(rebuilt).not.toBe(first);
  // Without the cache every request resolves and builds its own.
  const uncached = createRepositories(f.db);
  expect(await uncached.forSession(alice())).not.toBe(await uncached.forSession(alice()));
});

test("a burst of session reads resolves the workspace once, then again after the cache time", async () => {
  const { db, queries } = recordQueries();
  let now = 0;
  const repositories = createRepositories(db, { workspaceCacheMs: 5000, now: () => now });
  await Promise.all([repositories.forSession(alice()), repositories.forSession(alice())]);
  await repositories.forSession(alice());
  expect(queries).toHaveLength(1);
  now = 5000;
  await repositories.forSession(alice());
  expect(queries).toHaveLength(2);
});

test("without a cache time every session resolves the workspace", async () => {
  const { db, queries } = recordQueries();
  const repositories = createRepositories(db);
  await repositories.forSession(alice());
  await repositories.forSession(alice());
  expect(queries).toHaveLength(2);
});

test("a cached workspace is kept per user and organization, and a denied one is not kept", async () => {
  await f.unverifyEmail("alice");
  const repositories = createRepositories(f.db, { workspaceCacheMs: 5000 });
  expect(await rejection(repositories.forSession(alice()))).toBeInstanceOf(AccessDeniedError);
  await f.verifyEmails();
  await repositories.forSession(alice());
  expect(
    await rejection(repositories.forSession({ userId: "bob", organizationId: f.orgB })),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(repositories.forSession({ userId: "alice", organizationId: f.orgB })),
  ).toBeInstanceOf(AccessDeniedError);
});

test("a warm session cannot read or write projects after membership removal", async () => {
  let now = 0;
  const repositories = createRepositories(f.db, { workspaceCacheMs: 5000, now: () => now });
  const session = await repositories.forSession(alice());
  const project = (await session.projects.create({ name: "Cached" })).result;
  expect((await session.projects.get(project.entityId)).name).toBe("Cached");
  await f.db.delete(member).where(eq(member.id, "alice-a"));
  now = 4999;
  const cached = await repositories.forSession(alice());
  expect(cached).toBe(session);
  expect(await rejection(cached.projects.get(project.entityId))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(session.projects.create({ name: "Denied" }))).toBeInstanceOf(
    AccessDeniedError,
  );
  repositories.forgetWorkspaces();
  expect(await rejection(repositories.forSession(alice()))).toBeInstanceOf(AccessDeniedError);
});

test("an expired cached workspace denies a removed member", async () => {
  let now = 0;
  const repositories = createRepositories(f.db, { workspaceCacheMs: 5000, now: () => now });
  await repositories.forSession(alice());
  await f.db.delete(member).where(eq(member.id, "alice-a"));
  now = 5000;
  expect(await rejection(repositories.forSession(alice()))).toBeInstanceOf(AccessDeniedError);
});

test("workspace cache evicts oldest live entries when reaching its cap", async () => {
  await f.verifyEmails();
  const { db, queries } = recordQueries();
  const cache = createWorkspaceCache(db, 60_000, () => 0, 2);
  await cache.resolve(alice());
  await cache.resolve({ userId: "bob", organizationId: f.orgA });
  await cache.resolve({ userId: "outsider", organizationId: f.orgB });
  queries.length = 0;
  await cache.resolve({ userId: "bob", organizationId: f.orgA });
  await cache.resolve({ userId: "outsider", organizationId: f.orgB });
  expect(queries).toHaveLength(0);
  await cache.resolve(alice());
  expect(queries).toHaveLength(1);
});

test("refreshing an expired workspace below capacity moves it behind older live entries", async () => {
  const fourth = { userId: "alice", organizationId: f.orgB };
  await f.db.insert(member).values({
    id: "alice-b",
    ...fourth,
    role: "member",
  });
  await f.forSession(fourth.userId, fourth.organizationId);
  const { db, queries } = recordQueries();
  let now = 0;
  const cache = createWorkspaceCache(db, 5000, () => now, 3);
  const bob = { userId: "bob", organizationId: f.orgA };
  const outsider = { userId: "outsider", organizationId: f.orgB };
  await cache.resolve(alice());
  now = 1000;
  await cache.resolve(bob);
  now = 5000;
  const refreshed = await cache.resolve(alice());
  await cache.resolve(outsider);
  await cache.resolve(fourth);
  queries.length = 0;
  expect(await cache.resolve(alice())).toBe(refreshed);
  await cache.resolve(outsider);
  await cache.resolve(fourth);
  expect(queries).toHaveLength(0);
  await cache.resolve(bob);
  expect(queries).toHaveLength(1);
});
