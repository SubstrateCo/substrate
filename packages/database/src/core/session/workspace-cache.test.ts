import { AccessDeniedError } from "../../errors";
import { createRepositories } from "../../repositories";
import { setupDatabase } from "../../testing/database/database";
import { recordQueries } from "../../testing/queries";
import { rejection } from "../../testing/rejection";
import { member } from "../organizations/schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const alice = () => ({ userId: "alice", organizationId: f.orgA });

test("forgetting one user keeps unrelated warm workspaces", async () => {
  await f.verifyEmails();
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
  await f.verifyEmails();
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
  await f.verifyEmails();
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
  await f.verifyEmails();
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
  await f.verifyEmails();
  const { db, queries } = recordQueries();
  const repositories = createRepositories(db);
  await repositories.forSession(alice());
  await repositories.forSession(alice());
  expect(queries).toHaveLength(2);
});

test("a cached workspace is kept per user and organization, and a denied one is not kept", async () => {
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

test("a removed member reads until the cache is forgotten or expires, and can never write", async () => {
  await f.verifyEmails();
  let now = 0;
  const repositories = createRepositories(f.db, { workspaceCacheMs: 5000, now: () => now });
  const session = await repositories.forSession(alice());
  await f.db.delete(member).where(eq(member.id, "alice-a"));
  expect(await rejection(session.projects.create({ name: "Denied" }))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(
    await rejection((await repositories.forSession(alice())).projects.create({ name: "Denied" })),
  ).toBeInstanceOf(AccessDeniedError);
  repositories.forgetWorkspaces();
  expect(await rejection(repositories.forSession(alice()))).toBeInstanceOf(AccessDeniedError);
});

test("an expired cached workspace denies a removed member", async () => {
  await f.verifyEmails();
  let now = 0;
  const repositories = createRepositories(f.db, { workspaceCacheMs: 5000, now: () => now });
  await repositories.forSession(alice());
  await f.db.delete(member).where(eq(member.id, "alice-a"));
  now = 5000;
  expect(await rejection(repositories.forSession(alice()))).toBeInstanceOf(AccessDeniedError);
});
