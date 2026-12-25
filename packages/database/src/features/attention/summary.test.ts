import { ensureHumanActor } from "../../core/actors/provisioning/provisioning";
import {
  agentRoutines,
  connectionInvitations,
  invitation,
  member,
  notificationPreferences,
  notifications,
} from "../../schema";
import {
  agentWorkFixture,
  deviceAgentWork,
  ownerAgentWork,
} from "../../testing/agent-work/agent-work";
import { dmTurn } from "../../testing/agent-work/turns";
import { setupDatabase } from "../../testing/database/database";
import { messagingParticipants } from "../messaging/schema";
import { messagingConnections } from "../messaging/sharing.schema";
import { notificationWorkspacePreferences } from "../notifications/preferences/preferences.schema";
import { createFeedService } from "../notifications/service";
import { accountAttention } from "./summary";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const day = 86_400_000;
const dateIn = (timeZone: string, offsetDays = 0) =>
  new Date(Date.now() + offsetDays * day).toLocaleDateString("en-CA", { timeZone });
const inA = (count: number, timeZone: string | null = null) => ({
  count,
  organizations: [{ organizationId: f.orgA, count }],
  timeZone,
});

test("an account without workspace memberships has no attention", async () => {
  expect(await accountAttention(f.db, "missing")).toEqual({
    count: 0,
    organizations: [],
    timeZone: null,
  });
});

test("a mention in a channel counts until its Inbox group is read", async () => {
  await f.verifyEmails();
  const chat = f.messaging("alice");
  const channel = await chat.createConversation({ kind: "channel", name: "Launch" });
  await chat.addMembers(channel.id, ["bob@example.com"]);
  await chat.sendMessage(channel.id, `@[person:${f.bob}] Please review`);
  expect(await accountAttention(f.db, "bob")).toEqual(inA(1));
  expect(await accountAttention(f.db, "alice")).toEqual(inA(0));
  await createFeedService(f.db, { userId: "bob", organizationId: f.orgA }).markAllRead();
  expect(await accountAttention(f.db, "bob")).toEqual(inA(0));
});

test("a direct message counts through its notification until the conversation is read", async () => {
  await f.verifyEmails();
  const dm = await f.messaging("alice").createConversation({
    kind: "dm",
    emails: ["bob@example.com"],
  });
  const message = await f.messaging("alice").sendMessage(dm.id, "Hello Bob");
  expect(await accountAttention(f.db, "bob")).toEqual(inA(1));
  await f.messaging("bob").markRead(dm.id, message.id);
  expect(await accountAttention(f.db, "bob")).toEqual(inA(0));
});

test("channel messages at level all and record updates do not count", async () => {
  await f.verifyEmails();
  await f.db
    .insert(notificationWorkspacePreferences)
    .values({ organizationId: f.orgA, userId: "bob", channels: "all" });
  const chat = f.messaging("alice");
  const channel = await chat.createConversation({ kind: "channel", name: "Launch" });
  await chat.addMembers(channel.id, ["bob@example.com"]);
  await chat.sendMessage(channel.id, "Everyone, the release is out");
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Shared work" });
  await alice.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "edit",
  });
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Followed" });
  await f.db.insert(notifications).values({
    organizationId: f.orgA,
    recipientActorEntityId: f.bob,
    kind: "update",
    entityId: task.entityId,
    eventKey: "update",
    groupKey: `entity:${task.entityId}`,
  });
  const kinds = (await f.db.select().from(notifications))
    .filter((row) => row.recipientActorEntityId === f.bob && !row.readAt)
    .map((row) => row.kind)
    .toSorted();
  expect(kinds).toEqual(["access_granted", "message", "update"]);
  expect(await accountAttention(f.db, "bob")).toEqual(inA(0));
});

for (const mute of ["level", "until"] as const)
  test(`a muted direct message does not count, but a mention there does (${mute})`, async () => {
    await f.verifyEmails();
    const alice = f.messaging("alice");
    const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
    await f.db
      .update(messagingParticipants)
      .set(
        mute === "level"
          ? { notificationLevel: "nothing" }
          : { notificationsMutedUntil: new Date(Date.now() + day) },
      )
      .where(
        and(
          eq(messagingParticipants.conversationId, dm.id),
          eq(messagingParticipants.actorEntityId, f.bob),
        ),
      );
    await alice.sendMessage(dm.id, "Quiet message");
    expect(await accountAttention(f.db, "bob")).toEqual(inA(0));
    await alice.sendMessage(dm.id, `@[person:${f.bob}] Need you`);
    expect(await accountAttention(f.db, "bob")).toEqual(inA(1));
  });

test("totals include other memberships but not private messages or former workspaces", async () => {
  await f.verifyEmails();
  const first = f.messaging("alice");
  const a = await first.createConversation({ kind: "channel", name: "First" });
  await first.addMembers(a.id, ["bob@example.com"]);
  await first.sendMessage(a.id, `@[person:${f.bob}] First workspace`);
  const privateChannel = await first.createConversation({
    kind: "channel",
    name: "Private",
    private: true,
  });
  await first.sendMessage(privateChannel.id, "Not for Bob");
  await f.db.insert(member).values({
    id: "bob-b",
    userId: "bob",
    organizationId: f.orgB,
    role: "member",
  });
  const bobInB = await ensureHumanActor(f.db, { userId: "bob", organizationId: f.orgB });
  const second = f.messaging("outsider", f.orgB);
  const b = await second.createConversation({ kind: "channel", name: "Second" });
  await second.addMembers(b.id, ["bob@example.com"]);
  await second.sendMessage(b.id, `@[person:${bobInB.entityId}] Second workspace`);
  const summary = await accountAttention(f.db, "bob");
  expect(summary.count).toBe(2);
  expect(summary.organizations).toEqual(
    expect.arrayContaining([
      { organizationId: f.orgA, count: 1 },
      { organizationId: f.orgB, count: 1 },
    ]),
  );
  expect(summary.organizations).toHaveLength(2);
  await f.db.delete(member).where(eq(member.id, "bob-b"));
  expect(await accountAttention(f.db, "bob")).toEqual(inA(1));
});

test("due tasks use each membership's workspace and actor and disappear on removal", async () => {
  await f.verifyEmails();
  await f.db.insert(member).values({
    id: "bob-b",
    userId: "bob",
    organizationId: f.orgB,
    role: "member",
  });
  const bobInB = await ensureHumanActor(f.db, { userId: "bob", organizationId: f.orgB });
  for (const [organizationId, actorId] of [
    [f.orgA, f.bob],
    [f.orgB, bobInB.entityId],
  ] as const) {
    const bob = f.forActor(actorId, organizationId);
    const project = await bob.projects.create({ name: "Mine" });
    await bob.tasks.create({
      projectEntityId: project.entityId,
      title: "Due",
      assigneeActorEntityId: actorId,
      dueDate: dateIn("UTC", -1),
    });
  }
  expect(await accountAttention(f.db, "bob")).toMatchObject({
    count: 2,
    organizations: expect.arrayContaining([
      { organizationId: f.orgA, count: 1 },
      { organizationId: f.orgB, count: 1 },
    ]),
  });
  await f.db.delete(member).where(eq(member.id, "bob-b"));
  expect(await accountAttention(f.db, "bob")).toEqual(inA(1));
});

test("deleted message notifications and another recipient's notifications do not count", async () => {
  await f.verifyEmails();
  const chat = f.messaging("alice");
  const channel = await chat.createConversation({ kind: "channel", name: "Launch" });
  await chat.addMembers(channel.id, ["bob@example.com"]);
  const message = await chat.sendMessage(channel.id, `@[person:${f.bob}] Review`);
  expect(await accountAttention(f.db, "bob")).toMatchObject({ count: 1 });
  expect(await accountAttention(f.db, "outsider")).toMatchObject({ count: 0 });
  await chat.deleteMessage(message.id);
  expect(await accountAttention(f.db, "bob")).toMatchObject({ count: 0 });
});

test("assignments count per record and disappear after access is revoked", async () => {
  await f.verifyEmails();
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Shared work" });
  await alice.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "edit",
  });
  for (const title of ["First", "Second"])
    await alice.tasks.create({
      projectEntityId: project.entityId,
      title,
      assigneeActorEntityId: f.bob,
    });
  expect(await accountAttention(f.db, "bob")).toEqual(inA(2));
  await alice.permissions.revoke({ entityId: project.entityId, actorEntityId: f.bob });
  expect(await accountAttention(f.db, "bob")).toEqual(inA(0));
});

test("an overdue task counts once with its assignment and stops when completed or reassigned", async () => {
  await f.verifyEmails();
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Shared work" });
  await alice.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "edit",
  });
  const yesterday = dateIn("UTC", -1);
  const [done, moved] = await Promise.all(
    [yesterday, yesterday, dateIn("UTC", 2)].map((dueDate, index) =>
      alice.tasks.create({
        projectEntityId: project.entityId,
        title: `Task ${index}`,
        assigneeActorEntityId: f.bob,
        dueDate,
      }),
    ),
  );
  await createFeedService(f.db, { userId: "bob", organizationId: f.orgA }).markAllRead();
  // The two overdue tasks, not the one due later.
  expect(await accountAttention(f.db, "bob")).toEqual(inA(2));
  await alice.tasks.create({
    projectEntityId: project.entityId,
    title: "Newly assigned and overdue",
    assigneeActorEntityId: f.bob,
    dueDate: yesterday,
  });
  expect(await accountAttention(f.db, "bob")).toEqual(inA(3));
  await alice.tasks.update(done!.entityId, { status: "completed" });
  await alice.tasks.update(moved!.entityId, { assigneeActorEntityId: f.alice });
  expect(await accountAttention(f.db, "bob")).toEqual(inA(1));
  expect(await accountAttention(f.db, "alice")).toEqual(inA(1));
});

test("a task due today counts in the account's own time zone", async () => {
  await f.verifyEmails();
  const bob = f.forActor(f.bob);
  const project = await bob.projects.create({ name: "Mine" });
  // Kiritimati is always one calendar day ahead of Honolulu.
  await bob.tasks.create({
    projectEntityId: project.entityId,
    title: "Due in Kiritimati today",
    assigneeActorEntityId: f.bob,
    dueDate: dateIn("Pacific/Kiritimati"),
  });
  const zone = (timeZone: string) =>
    f.db
      .insert(notificationPreferences)
      .values({ userId: "bob", timeZone })
      .onConflictDoUpdate({ target: notificationPreferences.userId, set: { timeZone } });
  // The summary also carries the stored zone, so a client compares it without a settings read.
  await zone("Pacific/Kiritimati");
  expect(await accountAttention(f.db, "bob")).toEqual(inA(1, "Pacific/Kiritimati"));
  await zone("Pacific/Honolulu");
  expect(await accountAttention(f.db, "bob")).toEqual(inA(0, "Pacific/Honolulu"));
});

test("a routine awaiting approval counts until it is approved or ends", async () => {
  const fixture = await agentWorkFixture(f);
  const { agent } = fixture;
  const routine = (values: Partial<typeof agentRoutines.$inferInsert> = {}) =>
    f.db
      .insert(agentRoutines)
      .values({
        organizationId: agent.identity.organizationId,
        userAgentId: agent.agentId,
        agentActorEntityId: agent.actorId,
        ownerUserId: agent.identity.userId,
        name: "Digest",
        prompt: "Summarize the day.",
        cron: "0 9 * * *",
        timezone: "UTC",
        destinationConversationId: fixture.dm.id,
        ...values,
      })
      .returning();
  const [waiting] = await routine();
  await routine({ revision: 2, approvedRevision: 1, expiresAt: new Date(Date.now() - 1000) });
  await routine({ approvedRevision: null, maxRuns: 1, runsStarted: 1 });
  await routine({ approvedRevision: 1 });
  expect(await accountAttention(f.db, "alice")).toEqual(inA(1));
  expect(await accountAttention(f.db, "bob")).toEqual(inA(0));
  await f.db
    .update(agentRoutines)
    .set({ approvedRevision: 1 })
    .where(eq(agentRoutines.id, waiting!.id));
  expect(await accountAttention(f.db, "alice")).toEqual(inA(0));
});

test("a sharing request counts for the workspace's admins only", async () => {
  await f.verifyEmails();
  const request = (values: Partial<typeof connectionInvitations.$inferInsert>) =>
    f.db.insert(connectionInvitations).values({
      organizationId: f.orgB,
      inviterId: "outsider",
      email: "someone@example.com",
      expiresAt: new Date(Date.now() + day),
      ...values,
    });
  await request({ targetOrganizationId: f.orgA });
  await request({ targetOrganizationId: f.orgA, expiresAt: new Date(Date.now() - 1000) });
  await request({ targetOrganizationId: f.orgA, status: "declined" });
  // Alice owns A; Bob is a member there.
  expect(await accountAttention(f.db, "alice")).toEqual(inA(1));
  expect(await accountAttention(f.db, "bob")).toEqual(inA(0));
  expect(await accountAttention(f.db, "outsider")).toMatchObject({ count: 0 });
});

test("a workspace invitation counts in the account total only", async () => {
  await f.verifyEmails();
  const invite = (id: string, values: Partial<typeof invitation.$inferInsert> = {}) =>
    f.db.insert(invitation).values({
      id,
      organizationId: f.orgB,
      email: "bob@example.com",
      inviterId: "outsider",
      status: "pending",
      expiresAt: new Date(Date.now() + day),
      ...values,
    });
  await invite("pending");
  await invite("expired", { expiresAt: new Date(Date.now() - 1000) });
  await invite("accepted", { status: "accepted" });
  await invite("someone-else", { email: "alice@example.com", organizationId: f.orgA });
  expect(await accountAttention(f.db, "bob")).toEqual({
    count: 1,
    organizations: [{ organizationId: f.orgA, count: 0 }],
    timeZone: null,
  });
  // Alice is already a member of A.
  expect(await accountAttention(f.db, "alice")).toEqual(inA(0));
});

test("shared messages deduplicate across workspaces while retaining each workspace's visibility", async () => {
  await f.verifyEmails();
  await f.db.insert(member).values({
    id: "bob-b",
    userId: "bob",
    organizationId: f.orgB,
    role: "member",
  });
  const partner = await ensureHumanActor(f.db, { userId: "bob", organizationId: f.orgB });
  const alice = f.messaging("alice");
  const conversation = await alice.createConversation({
    kind: "group",
    emails: ["bob@example.com", "outside@example.com"],
  });
  await f.db.insert(messagingParticipants).values({
    conversationId: conversation.id,
    organizationId: f.orgB,
    actorEntityId: partner.entityId,
    actorType: "human",
    consentedAt: new Date(),
  });
  const message = await alice.sendMessage(
    conversation.id,
    `@[person:${f.bob}] @[person:${partner.entityId}] Shared review`,
  );
  const summary = await accountAttention(f.db, "bob");
  expect(summary.count).toBe(1);
  expect(summary.organizations).toEqual(
    expect.arrayContaining([
      { organizationId: f.orgA, count: 1 },
      { organizationId: f.orgB, count: 1 },
    ]),
  );
  expect(summary.organizations).toHaveLength(2);
  // Reading in one workspace must not clear the other workspace's unread message.
  await f.messaging("bob").markRead(conversation.id, message.id);
  expect(await accountAttention(f.db, "bob")).toEqual({
    count: 1,
    organizations: [
      { organizationId: f.orgA, count: 0 },
      { organizationId: f.orgB, count: 1 },
    ],
    timeZone: null,
  });
  await f.db.update(messagingConnections).set({ disconnectedAt: new Date() });
  expect(await accountAttention(f.db, "bob")).toEqual({
    count: 0,
    organizations: [
      { organizationId: f.orgA, count: 0 },
      { organizationId: f.orgB, count: 0 },
    ],
    timeZone: null,
  });
});

test("only the owner counts agent approvals, and working or answered requests do not count", async () => {
  const fixture = await agentWorkFixture(f);
  const turn = await fixture.turn(dmTurn(fixture.dm.id));
  expect(await accountAttention(f.db, "alice")).toMatchObject({ count: 0 });
  const device = await deviceAgentWork(f.db, fixture.agent.identity);
  const request = (
    await device.openRequest({
      turnId: turn.turnId,
      epoch: 0,
      kind: "permission",
      mode: "blocking",
      nativeRequestId: "attention-test",
      conversationId: fixture.dm.id,
      payload: {
        type: "approval",
        title: "Allow command?",
        detail: "Run the requested command",
        options: [
          { id: "allow", label: "Approve", style: "approve" },
          { id: "deny", label: "Decline", style: "deny" },
        ],
      },
    })
  ).result;
  expect(await accountAttention(f.db, "alice")).toMatchObject({
    count: 1,
    organizations: [{ organizationId: f.orgA, count: 1 }],
  });
  expect(await accountAttention(f.db, "bob")).toMatchObject({ count: 0 });
  const work = await ownerAgentWork(f.db, fixture.owner);
  await work.respondToRequest(request.id, { type: "approval", optionId: "deny" });
  expect(await accountAttention(f.db, "alice")).toMatchObject({ count: 0 });
});
