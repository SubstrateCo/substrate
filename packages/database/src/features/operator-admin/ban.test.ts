import { ensureHumanActor } from "../../core/actors/provisioning/provisioning";
import { actors } from "../../core/actors/schema";
import { userAgents } from "../../core/actors/user-agents.schema";
import { apikey } from "../../core/authentication/api-keys.schema";
import {
  oauthAccessToken,
  oauthConsent,
  oauthRefreshToken,
  oauthClient,
} from "../../core/authentication/oauth.schema";
import { account, session, user } from "../../core/authentication/schema";
import { member, organization } from "../../core/organizations/schema";
import { entityGrants } from "../../core/permissions/schema";
import { ownedAgent } from "../../testing/agent-work/agents";
import { connectCalendar, leaseCalendar } from "../../testing/calendar";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { calendars } from "../calendar/schema";
import { banOperatorUser, operatorBanImpact } from "./ban";
import { operatorOrganizations, operatorUsers } from "./directory";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const input = () => ({
  operatorUserId: "alice",
  userId: "bob",
  confirmation: "bob@example.com",
  reason: "Account closed",
});

test("directories load without a search and filter names, email and slug", async () => {
  expect((await operatorOrganizations(f.db, "", 0)).total).toBe(2);
  expect((await operatorOrganizations(f.db, "A", 0)).organizations.map((row) => row.id)).toEqual([
    f.orgA,
  ]);
  const people = await operatorUsers(f.db, "bob@", 0);
  expect(people.users).toMatchObject([{ id: "bob", memberships: [{ organizationId: f.orgA }] }]);
  expect((await operatorUsers(f.db, "", 25)).users).toEqual([]);
  expect((await operatorUsers(f.db, "%", 0)).users).toEqual([]);
});

test("ban revokes sessions and keys without changing password, memberships or shared records", async () => {
  await f.verifyEmails();
  await f.db.insert(account).values({
    id: "bob-password",
    userId: "bob",
    providerId: "credential",
    accountId: "bob",
    password: "unchanged-hash",
  });
  await f.db.insert(session).values({
    id: "bob-session",
    userId: "bob",
    token: "bob-token",
    expiresAt: new Date(Date.now() + 60_000),
  });
  await f.db.insert(apikey).values({
    id: "bob-key",
    referenceId: "bob",
    key: "key-hash",
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const conversation = await f.messaging("bob").createConversation({
    kind: "dm",
    emails: ["alice@example.com"],
  });
  await f.messaging("bob").sendMessage(conversation.id, "Keep this shared history.");
  await f.db.insert(oauthClient).values({ id: "client", clientId: "client", redirectUris: [] });
  await f.db.insert(oauthRefreshToken).values({
    id: "refresh",
    token: "refresh-hash",
    clientId: "client",
    userId: "bob",
    scopes: [],
  });
  await f.db.insert(oauthAccessToken).values({
    id: "access",
    token: "access-hash",
    clientId: "client",
    userId: "bob",
    refreshId: "refresh",
    scopes: [],
  });
  await f.db
    .insert(oauthConsent)
    .values({ id: "consent", clientId: "client", userId: "bob", scopes: [] });
  const result = await banOperatorUser(f.db, input());
  expect(result.hints).toContainEqual({ audience: ["user", "bob"], domain: "session" });
  expect(await f.db.select().from(session).where(eq(session.userId, "bob"))).toEqual([]);
  expect(await f.db.select().from(apikey).where(eq(apikey.referenceId, "bob"))).toEqual([]);
  expect(
    await f.db.select().from(oauthRefreshToken).where(eq(oauthRefreshToken.userId, "bob")),
  ).toEqual([]);
  expect(
    await f.db.select().from(oauthAccessToken).where(eq(oauthAccessToken.userId, "bob")),
  ).toEqual([]);
  expect(await f.db.select().from(oauthConsent).where(eq(oauthConsent.userId, "bob"))).toEqual([]);
  expect(await f.db.select().from(oauthClient)).toHaveLength(1);
  expect((await f.db.select().from(account).where(eq(account.userId, "bob")))[0]!.password).toBe(
    "unchanged-hash",
  );
  expect((await f.db.select().from(user).where(eq(user.id, "bob")))[0]).toMatchObject({
    banned: true,
    banExpires: null,
    banReason: "Account closed",
  });
  expect(
    (await f.db.select().from(actors).where(eq(actors.entityId, f.bob)))[0]!.disabledAt,
  ).not.toBeNull();
  expect(await f.db.select().from(member).where(eq(member.userId, "bob"))).toHaveLength(1);
  expect(await f.db.select().from(organization)).toHaveLength(2);
  expect(await f.messaging("alice").listConversations()).toEqual(
    expect.arrayContaining([expect.objectContaining({ id: conversation.id })]),
  );
  expect(await f.messaging("alice").listMessages(conversation.id)).toEqual(
    expect.arrayContaining([expect.objectContaining({ body: "Keep this shared history." })]),
  );
  await banOperatorUser(f.db, input());
  expect((await f.db.select().from(user).where(eq(user.id, "bob")))[0]!.banExpires).toBeNull();
});

test("self bans, operator bans, stale confirmations and sole owners are rejected without revocation", async () => {
  await f.verifyEmails();
  expect(
    await rejection(
      banOperatorUser(f.db, { ...input(), userId: "alice", confirmation: "alice@example.com" }),
    ),
  ).toMatchObject({ message: expect.stringContaining("yourself") });
  expect(
    await rejection(banOperatorUser(f.db, { ...input(), confirmation: "wrong" })),
  ).toMatchObject({ message: expect.stringContaining("confirmation") });
  expect(
    await rejection(
      banOperatorUser(f.db, {
        ...input(),
        userId: "outsider",
        confirmation: "outside@example.com",
      }),
    ),
  ).toMatchObject({ message: expect.stringContaining("owner") });
  await f.db.update(user).set({ role: "operator" }).where(eq(user.id, "bob"));
  expect((await operatorBanImpact(f.db, "bob"))!.blockers.join(" ")).toContain("operator");
  expect(await rejection(banOperatorUser(f.db, input()))).toMatchObject({
    message: expect.stringContaining("operator"),
  });
  expect((await f.db.select().from(user).where(eq(user.id, "bob")))[0]!.banned).toBe(false);
});

test("concurrent bans cannot remove both active organization owners", async () => {
  await f.verifyEmails();
  await f.db.insert(member).values({
    id: "bob-b",
    userId: "bob",
    organizationId: f.orgB,
    role: "owner",
  });
  await ensureHumanActor(f.db, { userId: "bob", organizationId: f.orgB });
  const results = await Promise.allSettled([
    banOperatorUser(f.db, input()),
    banOperatorUser(f.db, { ...input(), userId: "outsider", confirmation: "outside@example.com" }),
  ]);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  const people = await f.db.select({ id: user.id, banned: user.banned }).from(user);
  expect(
    people.filter((person) => ["bob", "outsider"].includes(person.id) && !person.banned),
  ).toHaveLength(1);
});

test("a user's projects must keep another active owner before their account can be banned", async () => {
  await f.verifyEmails();
  const project = await f.forActor(f.bob).projects.create({ name: "Shared project" });
  expect((await operatorBanImpact(f.db, "bob"))!.blockers.join(" ")).toContain("resources");
  expect(await rejection(banOperatorUser(f.db, input()))).toMatchObject({
    message: expect.stringContaining("resources"),
  });
  await f.db.insert(entityGrants).values({
    organizationId: f.orgA,
    entityId: project.entityId,
    actorEntityId: f.alice,
    level: "owner",
  });
  await banOperatorUser(f.db, input());
  expect(await f.forActor(f.alice).projects.get(project.entityId)).toMatchObject({
    entityId: project.entityId,
    name: "Shared project",
  });
});

test("a ban disables owned agents and cancels calendar leases without deleting their records", async () => {
  await f.verifyEmails();
  const agent = await ownedAgent(f, "bob");
  const { calendar } = await connectCalendar(f.db, { userId: "bob", organizationId: f.orgA });
  await leaseCalendar(f.db, calendar.entityId);
  await banOperatorUser(f.db, input());
  const [storedAgent] = await f.db
    .select()
    .from(userAgents)
    .where(eq(userAgents.id, agent.agentId));
  expect(storedAgent).toMatchObject({ enabled: false, deletedAt: null });
  const [storedCalendar] = await f.db
    .select()
    .from(calendars)
    .where(eq(calendars.entityId, calendar.entityId));
  expect(storedCalendar).toMatchObject({
    syncStatus: "paused",
    nextSyncAt: null,
    syncLeaseToken: null,
    syncLeaseExpiresAt: null,
  });
});
