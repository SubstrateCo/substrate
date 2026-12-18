import { createActor, ensureHumanActor } from "../../core/actors/provisioning/provisioning";
import { AccessDeniedError, ValidationError } from "../../errors";
import {
  actors,
  entities,
  member,
  messagingMessages,
  organizationConnections,
  presenceAccountPreferences,
  presencePreferences,
  realtimeOutbox,
  user,
} from "../../schema";
import { setupDatabase } from "../../testing/database/database";
import { connectOrganizations } from "../../testing/messaging";
import { rejection } from "../../testing/rejection";
import { createMessagingService } from "../messaging/service";
import { createSharingService } from "../messaging/sharing/service";
import {
  authorizedPresencePeople,
  readPresenceAvailability,
  readPresencePreferences,
  writePresencePreferences,
} from "./repository";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();
const alice = () => ({ userId: "alice", organizationId: f.orgA });
const outsider = () => ({ userId: "outsider", organizationId: f.orgB });
const watched = async (identity = alice()) =>
  (await authorizedPresencePeople(f.db, identity, [f.alice, f.bob, f.outsider])).map(
    (p) => p.actorId,
  );

async function sharedChannel(privateChannel = false) {
  const host = createMessagingService(f.db, alice());
  const sharing = createSharingService(f.db, alice());
  const channel = await host.createConversation({
    kind: "channel",
    name: "Presence",
    private: privateChannel,
  });
  await connectOrganizations(f.db, f.orgA, f.orgB);
  await sharing.shareWithOrganization(channel.id, f.orgB);
  await host.addMembers(channel.id, ["outside@example.com"]);
  return { channel, host, sharing };
}

test("presence availability spans workspaces while privacy isolates workspaces and users", async () => {
  await f.verifyEmails();
  await f.db.insert(member).values({ id: "alice-b", userId: "alice", organizationId: f.orgB });
  await ensureHumanActor(f.db, { userId: "alice", organizationId: f.orgB });
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  await writePresencePreferences(f.db, alice(), { mode: "away", expiresAt });
  const { result } = await writePresencePreferences(f.db, alice(), { partnerSharing: false });
  expect(result.preferences).toEqual({
    mode: "away",
    expiresAt,
    sharing: true,
    partnerSharing: false,
  });
  expect(
    (await readPresencePreferences(f.db, { userId: "alice", organizationId: f.orgB })).preferences
      .mode,
  ).toBe("away");
  expect(
    (await readPresencePreferences(f.db, { userId: "alice", organizationId: f.orgB })).preferences
      .partnerSharing,
  ).toBe(true);
  expect(
    (await readPresencePreferences(f.db, { userId: "bob", organizationId: f.orgA })).preferences
      .partnerSharing,
  ).toBe(true);
  expect(
    await rejection(writePresencePreferences(f.db, alice(), { mode: "automatic", expiresAt })),
  ).toBeInstanceOf(ValidationError);
  expect(
    await rejection(
      writePresencePreferences(f.db, alice(), {
        mode: "away",
        expiresAt: new Date(0).toISOString(),
      }),
    ),
  ).toBeInstanceOf(ValidationError);
  expect((await readPresencePreferences(f.db, alice())).preferences).toEqual(result.preferences);
});

test("presence expired manual away reads as automatic and membership deletion removes private preferences", async () => {
  await f.verifyEmails();
  await writePresencePreferences(f.db, alice(), { mode: "away", sharing: false });
  await f.db.update(presenceAccountPreferences).set({ expiresAt: new Date(0) });
  expect((await readPresenceAvailability(f.db, "alice")).preferences).toMatchObject({
    mode: "away",
    expiresAt: new Date(0).toISOString(),
  });
  expect((await readPresencePreferences(f.db, alice())).preferences).toEqual({
    mode: "automatic",
    expiresAt: null,
    sharing: false,
    partnerSharing: true,
  });
  await f.db.delete(member).where(eq(member.id, "alice-a"));
  expect(await f.db.select().from(presencePreferences)).toEqual([]);
  expect(await f.db.select().from(presenceAccountPreferences)).toHaveLength(1);
  expect(await rejection(readPresencePreferences(f.db, alice()))).toBeInstanceOf(AccessDeniedError);
});

test("presence watches reject unrelated partners and unverified, disabled or deleted subjects", async () => {
  await f.verifyEmails();
  const initial = await watched();
  expect(initial).toEqual(expect.arrayContaining([f.alice, f.bob]));
  expect(initial).not.toContain(f.outsider);
  await f.db.update(user).set({ emailVerified: false }).where(eq(user.id, "bob"));
  expect(await watched()).not.toContain(f.bob);
  await f.db.update(actors).set({ disabledAt: new Date() }).where(eq(actors.entityId, f.bob));
  expect(await watched()).not.toContain(f.bob);
  await f.db.update(entities).set({ deletedAt: new Date() }).where(eq(entities.entityId, f.bob));
  expect(await watched()).not.toContain(f.bob);
  expect(
    await rejection(authorizedPresencePeople(f.db, outsider(), Array(101).fill(f.alice))),
  ).toBeInstanceOf(ValidationError);
});

for (const privateChannel of [false, true])
  test(`presence permits only live approved people across ${privateChannel ? "private" : "public"} shared channels`, async () => {
    await f.verifyEmails();
    const s = await sharedChannel(privateChannel);
    expect(await watched()).toContain(f.outsider);
    const partnerPeople = await watched(outsider());
    expect(partnerPeople).toContain(f.alice);
    // A public host directory is not available to the external participant.
    expect(partnerPeople).not.toContain(f.bob);
    await f.db.insert(member).values({ id: "bob-b", userId: "bob", organizationId: f.orgB });
    const bobB = await ensureHumanActor(f.db, { userId: "bob", organizationId: f.orgB });
    expect(await authorizedPresencePeople(f.db, alice(), [bobB.entityId])).toEqual([]);
    const second = await sharedChannel(privateChannel);
    await s.sharing.remove(s.channel.id, f.outsider);
    expect(await watched()).toContain(f.outsider);
    await second.sharing.remove(second.channel.id, f.outsider);
    expect(await watched()).not.toContain(f.outsider);
  });

test("presence membership rejoin cannot reuse previous partner consent", async () => {
  await f.verifyEmails();
  await sharedChannel();
  expect(await watched()).toContain(f.outsider);
  await f.db.delete(member).where(eq(member.id, "outsider-b"));
  await f.db.insert(member).values({
    id: "outsider-rejoined",
    userId: "outsider",
    organizationId: f.orgB,
    createdAt: new Date(Date.now() + 1_000),
  });
  expect(await watched()).not.toContain(f.outsider);
});

test("presence never watches agent actors, including agents in the viewer workspace", async () => {
  await f.verifyEmails();
  const agent = await createActor(f.db, { type: "agent", organizationId: f.orgA });
  expect(await authorizedPresencePeople(f.db, alice(), [agent.entityId])).toEqual([]);
});

test("presence preference invalidation commits privately with SQL and never persists activity state", async () => {
  await f.verifyEmails();
  const committed = await writePresencePreferences(f.db, alice(), {
    sharing: false,
    mode: "offline",
  });
  expect(committed.hints).toEqual([
    { audience: ["user", "alice"], domain: "presence-preferences" },
  ]);
  if (!committed.outbox) throw new Error("Missing durable preference invalidation");
  const [row] = await f.db
    .select()
    .from(realtimeOutbox)
    .where(eq(realtimeOutbox.id, committed.outbox.id));
  expect(row?.changes).toEqual([
    {
      id: expect.any(String),
      audience: ["user", "alice"],
      domain: "presence-preferences",
    },
  ]);
});

test("presence a historical author without live participation is not an authorized partner", async () => {
  await f.verifyEmails();
  const s = await sharedChannel();
  const partner = createMessagingService(f.db, outsider());
  const sent = await partner.sendMessage(s.channel.id, "Historical context");
  await partner.leaveConversation(s.channel.id);
  expect(await watched()).not.toContain(f.outsider);
  const [message] = await f.db
    .select()
    .from(messagingMessages)
    .where(eq(messagingMessages.id, sent.id));
  expect(message?.authorActorEntityId).toBe(f.outsider);
});

test("presence approved limited connections still authorize exact live channel partners", async () => {
  await f.verifyEmails();
  await sharedChannel();
  await f.db.update(organizationConnections).set({ approval: "limited" });
  expect(await watched()).toContain(f.outsider);
  expect(await watched(outsider())).toContain(f.alice);
});

test("presence saving the stored values again writes nothing and sends no hint", async () => {
  await f.verifyEmails();
  // A first save on defaults creates the rows and changes the mode.
  const first = await writePresencePreferences(f.db, alice(), { mode: "away" });
  expect(first.hints).toHaveLength(1);
  expect(first.result.globalChanged).toBe(true);
  const versions = () =>
    f.db.execute(sql`
    select 'account' as scope, xmin::text, ctid::text from presence_account_preferences
    union all select 'workspace', xmin::text, ctid::text from presence_preferences
    order by scope`);
  const before = await versions();
  expect(before).toHaveLength(2);
  const repeated = await writePresencePreferences(f.db, alice(), { mode: "away", sharing: true });
  expect(repeated.hints).toEqual([]);
  expect(repeated.result).toMatchObject({
    preferences: { mode: "away", sharing: true },
    revision: first.result.revision,
    globalChanged: false,
  });
  expect(await versions()).toEqual(before);
  // A real change still writes.
  expect((await writePresencePreferences(f.db, alice(), { mode: "automatic" })).hints).toHaveLength(
    1,
  );
});
