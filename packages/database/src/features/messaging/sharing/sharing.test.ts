import { realtimeKeys } from "@substrate/contracts/realtime";

import { userAgents } from "../../../core/actors/user-agents.schema";
import { commit } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import { AccessDeniedError, ValidationError } from "../../../errors";
import * as schema from "../../../schema";
import { member, user } from "../../../schema";
import { insertAgentActor } from "../../../testing/agent-work/agents";
import { discardEffects } from "../../../testing/database/connection";
import { setupDatabase } from "../../../testing/database/database";
import { connectOrganizations } from "../../../testing/messaging";
import { receivesChange } from "../../../testing/realtime";
import { rejection } from "../../../testing/rejection";
import { createContextService } from "../../context/service";
import { messagingParticipants } from "../schema";
import { createMessagingService } from "../service";
import { messagingSharingEvents } from "../sharing.schema";
import { clearMembershipSharing } from "./committed";
import { createSharingService } from "./service";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const host = () => createMessagingService(f.db, { userId: "alice", organizationId: f.orgA });
const partner = (userId = "outsider", organizationId = f.orgB) =>
  createMessagingService(f.db, { userId, organizationId });
const sharing = (userId = "alice", organizationId = f.orgA) =>
  createSharingService(f.db, { userId, organizationId });
const outsider = { userId: "outsider", organizationId: f.orgB };

async function channel(isPrivate = true, name = "Partners") {
  await f.db.update(user).set({ emailVerified: true });
  return host().createConversation({ kind: "channel", name, private: isPrivate });
}

/** A channel shared with organization B, with the outsider added as a member. */
async function sharedChannel(isPrivate = true) {
  const c = await channel(isPrivate);
  await connectOrganizations(f.db, f.orgA, f.orgB);
  await sharing().shareWithOrganization(c.id, f.orgB);
  await host().addMembers(c.id, ["outside@example.com"]);
  return c;
}

test("sharing a public channel lets every member of the connected organization read and join it at once", async () => {
  const c = await channel(false);
  await host().sendMessage(c.id, "Full history is shared");
  await connectOrganizations(f.db, f.orgA, f.orgB);
  expect(await rejection(partner().listMessages(c.id))).toBeInstanceOf(AccessDeniedError);
  expect(await sharing().shareWithOrganization(c.id, f.orgB)).toEqual({ shared: true });
  expect(await partner().listMessages(c.id)).toMatchObject([{ body: "Full history is shared" }]);
  expect((await partner().listConversations())[0]).toMatchObject({ id: c.id, joined: false });
  await partner().joinConversation(c.id);
  expect((await partner().listConversations())[0]).toMatchObject({ id: c.id, joined: true });
  await partner().sendMessage(c.id, "Hello from B");
  expect((await host().listMessages(c.id)).map((message) => message.body)).toContain(
    "Hello from B",
  );
  await f.db.insert(member).values({ id: "bob-b", userId: "bob", organizationId: f.orgB });
  expect(await partner("bob").listMessages(c.id)).toHaveLength(2);
});

test("sharing hints the organizations whose access changed and the partner admins, not both whole workspaces", async () => {
  await connectOrganizations(f.db, f.orgA, f.orgB);
  await f.db.insert(member).values({ id: "bob-b", userId: "bob", organizationId: f.orgB });
  const share = async (conversationId: string) =>
    (
      await commit(f.db, (tx) =>
        createSharingService(tx, { userId: "alice", organizationId: f.orgA }).shareWithOrganization(
          conversationId,
          f.orgB,
        ),
      )
    ).hints;
  const members = (conversationId: string) => ({
    audience: realtimeKeys.conversation(conversationId),
    domain: "messaging" as const,
    scope: "members" as const,
  });
  const open = await channel(false, "Open");
  expect(await share(open.id)).toEqual([
    members(open.id),
    { audience: realtimeKeys.organization(f.orgB), domain: "access" },
  ]);
  const closed = await channel(true, "Closed");
  expect(await share(closed.id)).toEqual([
    members(closed.id),
    { audience: realtimeKeys.actor(f.orgB, f.outsider), domain: "messaging", scope: "members" },
  ]);
  expect((await sharing("outsider", f.orgB).listConversations()).map((row) => row.id)).toContain(
    closed.id,
  );
});

test("removing partners hints the people who leave and the channel's readers, not the host workspace", async () => {
  const committed = <T>(work: (tx: DatabaseExecutor) => Promise<T>) =>
    commit(f.db, work).then((result) => result.hints);
  const members = (conversationId: string) => ({
    audience: realtimeKeys.conversation(conversationId),
    domain: "messaging" as const,
    scope: "members" as const,
  });
  const leaves = { audience: realtimeKeys.user("outsider"), domain: "access" as const };
  const removed = await sharedChannel();
  expect(
    await committed((tx) =>
      createSharingService(tx, { userId: "alice", organizationId: f.orgA }).remove(
        removed.id,
        f.outsider,
      ),
    ),
  ).toEqual([leaves, members(removed.id)]);
  const closed = await channel(true, "Closed");
  await sharing().shareWithOrganization(closed.id, f.orgB);
  await host().addMembers(closed.id, ["outside@example.com"]);
  expect(
    await committed((tx) =>
      createSharingService(tx, { userId: "alice", organizationId: f.orgA }).disconnect(
        closed.id,
        f.orgB,
      ),
    ),
  ).toEqual([
    leaves,
    members(closed.id),
    { audience: realtimeKeys.actor(f.orgB, f.outsider), domain: "messaging", scope: "members" },
  ]);
  const open = await channel(false, "Open");
  await sharing().shareWithOrganization(open.id, f.orgB);
  await partner().joinConversation(open.id);
  expect(
    await committed((tx) =>
      createSharingService(tx, { userId: "alice", organizationId: f.orgA }).disconnect(
        open.id,
        f.orgB,
      ),
    ),
  ).toEqual([
    leaves,
    members(open.id),
    { audience: realtimeKeys.organization(f.orgB), domain: "access" },
  ]);
  expect(await rejection(partner().listMessages(open.id))).toBeInstanceOf(AccessDeniedError);
});

test("a partner who posts in a public shared channel without joining first becomes a listed member", async () => {
  const c = await channel(false);
  await connectOrganizations(f.db, f.orgA, f.orgB);
  await sharing().shareWithOrganization(c.id, f.orgB);
  const sent = await partner().sendMessage(c.id, "Hello before joining");
  await host().toggleReaction(sent.id, "👍");
  expect((await host().listMembers(c.id)).map((person) => person.userId)).toEqual(
    expect.arrayContaining(["outsider"]),
  );
  expect((await partner().listConversations())[0]).toMatchObject({ joined: true });
});

test("a private shared channel admits only the partner people its owner adds, with no accept step", async () => {
  const c = await channel();
  await connectOrganizations(f.db, f.orgA, f.orgB);
  await sharing().shareWithOrganization(c.id, f.orgB);
  expect(await rejection(partner().listMessages(c.id))).toBeInstanceOf(AccessDeniedError);
  expect(await host().addMembers(c.id, ["outside@example.com"])).toEqual({ added: 1 });
  expect(await partner().listMessages(c.id)).toEqual([]);
  await f.db.insert(member).values({ id: "bob-b", userId: "bob", organizationId: f.orgB });
  expect(await rejection(partner("bob").listMessages(c.id))).toBeInstanceOf(AccessDeniedError);
});

test("people from an organization the channel is not shared with cannot be added", async () => {
  const c = await channel();
  await connectOrganizations(f.db, f.orgA, f.orgB);
  expect(await rejection(host().addMembers(c.id, ["outside@example.com"]))).toBeInstanceOf(
    ValidationError,
  );
  expect(
    await rejection(host().addMembers(c.id, ["nobody@example.com"])),
    "Unknown addresses are no longer invited",
  ).toBeInstanceOf(ValidationError);
  expect(
    await rejection(host().createConversation({ kind: "dm", emails: ["outside@example.com"] })),
  ).toBeInstanceOf(ValidationError);
  expect(await rejection(partner().listMessages(c.id))).toBeInstanceOf(AccessDeniedError);
});

test("only the channel owner shares, only channels are shared, and only with connected organizations", async () => {
  const c = await channel();
  expect(await rejection(sharing().shareWithOrganization(c.id, f.orgB))).toBeInstanceOf(
    AccessDeniedError,
  );
  await connectOrganizations(f.db, f.orgA, f.orgB);
  expect(await rejection(sharing("bob").shareWithOrganization(c.id, f.orgB))).toBeInstanceOf(
    AccessDeniedError,
  );
  const dm = await host().createConversation({ kind: "dm", emails: ["bob@example.com"] });
  expect(await rejection(sharing().shareWithOrganization(dm.id, f.orgB))).toBeInstanceOf(
    AccessDeniedError,
  );
  await sharing().shareWithOrganization(c.id, f.orgB);
  expect(await rejection(sharing().shareWithOrganization(c.id, f.orgB))).toBeInstanceOf(
    ValidationError,
  );
  expect((await f.db.select().from(messagingSharingEvents)).map((event) => event.action)).toEqual([
    "shared",
  ]);
});

test("listed members mark people from another organization as external for each viewer", async () => {
  const c = await sharedChannel();
  const external = async (userId: string, organizationId: string) =>
    Object.fromEntries(
      (await createMessagingService(f.db, { userId, organizationId }).listMembers(c.id)).map(
        (person) => [person.userId, person.external],
      ),
    );
  expect(await external("alice", f.orgA)).toEqual({ alice: false, outsider: true });
  expect(await external("outsider", f.orgB)).toEqual({ alice: true, outsider: false });
});

test("channel readers see the host and all active partner organizations, but not disconnected ones", async () => {
  const c = await sharedChannel();
  await f.db.insert(schema.organization).values({ id: "org-c", name: "C", slug: "c" });
  await f.db
    .insert(user)
    .values({ id: "carol", name: "Carol", email: "carol@example.com", emailVerified: true });
  await f.db
    .insert(member)
    .values({ id: "carol-c", userId: "carol", organizationId: "org-c", role: "owner" });
  await connectOrganizations(f.db, f.orgA, "org-c");
  await sharing().shareWithOrganization(c.id, "org-c");
  await host().addMembers(c.id, ["carol@example.com"]);
  const [row] = await partner().listConversations();
  expect(row!.organizations).toEqual([
    { id: f.orgA, name: "A", logo: null, host: true, own: false },
    { id: f.orgB, name: "B", logo: null, host: false, own: true },
    { id: "org-c", name: "C", logo: null, host: false, own: false },
  ]);
  expect(await partner().listMembers(c.id)).toEqual(
    expect.arrayContaining([expect.objectContaining({ userId: "carol", organizationId: "org-c" })]),
  );
  await sharing().disconnect(c.id, "org-c");
  expect((await partner().listConversations())[0]!.organizations.map((org) => org.id)).toEqual([
    f.orgA,
    f.orgB,
  ]);
  await sharing().disconnect(c.id, f.orgB);
  expect(await partner().listConversations()).toEqual([]);
});

test("shared channel lists include the opposing organization's logo for each workspace", async () => {
  const c = await sharedChannel();
  await f.db
    .update(schema.organization)
    .set({ logo: "/substrate.png" })
    .where(eq(schema.organization.id, f.orgA));
  await f.db
    .update(schema.organization)
    .set({ logo: "/linear.png" })
    .where(eq(schema.organization.id, f.orgB));
  const opposing = async (service: ReturnType<typeof host>) =>
    (await service.listConversations())
      .find((row) => row.id === c.id)!
      .organizations.filter((org) => !org.own);
  expect(await opposing(host())).toMatchObject([{ id: f.orgB, logo: "/linear.png" }]);
  expect(await opposing(partner())).toMatchObject([{ id: f.orgA, logo: "/substrate.png" }]);
});

test("a public shared channel reaches the partner workspace before anyone joins, until sharing stops", async () => {
  const c = await channel(false);
  await connectOrganizations(f.db, f.orgA, f.orgB);
  expect(await receivesChange(f.db, outsider, realtimeKeys.conversation(c.id))).toBe(false);
  await sharing().shareWithOrganization(c.id, f.orgB);
  expect(await receivesChange(f.db, outsider, realtimeKeys.conversation(c.id))).toBe(true);
  await sharing().disconnect(c.id, f.orgB);
  expect(await receivesChange(f.db, outsider, realtimeKeys.conversation(c.id))).toBe(false);
  expect(await rejection(partner().listMessages(c.id))).toBeInstanceOf(AccessDeniedError);
});

test("stopping sharing removes search, profiles, realtime and owner-based agent reads", async () => {
  const c = await sharedChannel();
  const message = await host().sendMessage(c.id, "Searchable shared history");
  const context = createContextService(f.db, outsider);
  const [definition] = await f.db
    .insert(userAgents)
    .values({
      userId: "outsider",
      organizationId: f.orgB,
      name: "Partner helper",
      avatarCode: "100000",
      harness: "opencode",
      instructions: "",
    })
    .returning();
  const agent = await insertAgentActor(f.db, { ...outsider, userAgentId: definition!.id });
  const agentChat = createMessagingService(f.db, { ...outsider, actorEntityId: agent.entityId });
  await partner().addAgent(c.id, definition!.id);
  expect((await host().listConversations())[0]!.members).toEqual(
    expect.arrayContaining([expect.objectContaining({ actorId: agent.entityId })]),
  );
  expect(await context.search({ query: "Searchable", kind: "message" })).toHaveLength(1);
  expect(await agentChat.listMessages(c.id)).toHaveLength(1);
  expect((await agentChat.listConversations())[0]!.canShare).toBe(false);
  expect(await receivesChange(f.db, outsider, realtimeKeys.conversation(c.id))).toBe(true);
  await sharing().disconnect(c.id, f.orgB);
  expect(await context.search({ query: "Searchable", kind: "message" })).toEqual([]);
  expect(await receivesChange(f.db, outsider, realtimeKeys.conversation(c.id))).toBe(false);
  expect(await rejection(agentChat.listMessages(c.id))).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(context.messageTarget(c.id, message.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(partner().getProfile(c.id, f.alice))).toBeInstanceOf(AccessDeniedError);
  expect(await host().listMessages(c.id)).toHaveLength(1);
});

test("sharing again after stopping needs the people to be added again", async () => {
  const c = await sharedChannel();
  await sharing().disconnect(c.id, f.orgB);
  await sharing().shareWithOrganization(c.id, f.orgB);
  expect(await rejection(partner().listMessages(c.id))).toBeInstanceOf(AccessDeniedError);
  await host().addMembers(c.id, ["outside@example.com"]);
  expect(await partner().listMessages(c.id)).toEqual([]);
});

test("leaving and rejoining an organization does not restore earlier partner participation", async () => {
  const c = await sharedChannel();
  const [participant] = await f.db
    .select()
    .from(messagingParticipants)
    .where(eq(messagingParticipants.actorEntityId, f.outsider));
  await f.db.delete(member).where(eq(member.userId, "outsider"));
  await f.db.insert(member).values({
    id: "outsider-rejoined",
    userId: "outsider",
    organizationId: f.orgB,
    role: "owner",
    createdAt: new Date(participant!.consentedAt!.getTime() + 1),
  });
  expect(await rejection(partner().listMessages(c.id))).toBeInstanceOf(AccessDeniedError);
  expect(await receivesChange(f.db, outsider, realtimeKeys.conversation(c.id))).toBe(false);
  await clearMembershipSharing(f.db, "outsider", f.orgB);
  const [removed] = await f.db
    .select()
    .from(messagingParticipants)
    .where(eq(messagingParticipants.actorEntityId, f.outsider));
  expect(removed!.consentedAt).toBeNull();
  expect(removed!.leftAt).not.toBeNull();
});

test("membership cleanup uses one transaction, collects hints and rolls back on failure", async () => {
  await sharedChannel();
  const before = await f.db.select().from(messagingParticipants);
  const failure = new Error("Abort membership cleanup");
  let count = 0;
  let abort = true;
  const track = (db: DatabaseExecutor): DatabaseExecutor =>
    discardEffects(
      new Proxy(db, {
        get(target, property: keyof DatabaseExecutor) {
          if (property !== "transaction") return target[property];
          return <T>(work: (tx: DatabaseExecutor) => Promise<T>) => {
            count++;
            return target.transaction(async (tx) => {
              const result = await work(track(tx));
              if (abort) throw failure;
              return result;
            });
          };
        },
      }),
    );
  const db = track(f.db);
  expect(await rejection(clearMembershipSharing(db, "outsider", f.orgB))).toBe(failure);
  expect(count).toBe(1);
  expect(await f.db.select().from(messagingParticipants)).toEqual(before);
  count = 0;
  abort = false;
  const committed = await clearMembershipSharing(db, "outsider", f.orgB);
  expect(count).toBe(1);
  expect(committed.result).toBeNull();
  expect(committed.hints).toContainEqual({
    audience: realtimeKeys.user("outsider"),
    domain: "access",
  });
});

test("a partner admin manages only their own organization's access", async () => {
  const c = await sharedChannel();
  await f.db.insert(member).values({ id: "bob-b", userId: "bob", organizationId: f.orgB });
  expect(await rejection(sharing("bob", f.orgB).remove(c.id, f.outsider))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(sharing("outsider", f.orgB).disconnect(c.id, f.orgA))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(
    await rejection(sharing("outsider", f.orgB).shareWithOrganization(c.id, f.orgB)),
  ).toBeInstanceOf(AccessDeniedError);
  expect((await partner().listConversations())[0]!.canShare).toBe(true);
  await sharing("outsider", f.orgB).disconnect(c.id, f.orgB);
  expect(await rejection(partner().listMessages(c.id))).toBeInstanceOf(AccessDeniedError);
});

test("the sharing list names each shared channel and tags its partner for admins of both sides", async () => {
  const shared = await sharedChannel();
  const unshared = await host().createConversation({ kind: "channel", name: "Internal" });
  const rows = new Map((await sharing().listConversations()).map((row) => [row.id, row]));
  expect(rows.get(shared.id)).toMatchObject({
    kind: "channel",
    displayName: "Partners",
    accessible: true,
    partnerOrganizationName: "B",
    partnerOrganizationCount: 1,
    participantCount: 2,
    status: "connected",
  });
  expect(rows.has(unshared.id), "Unshared channels stay off the sharing list").toBe(false);
  expect(await sharing("outsider", f.orgB).listConversations()).toMatchObject([
    { id: shared.id, displayName: "Partners", partnerOrganizationName: "A", status: "connected" },
  ]);
});

test("the sharing list hides participant counts of a channel the partner admin cannot open", async () => {
  const c = await channel();
  await connectOrganizations(f.db, f.orgA, f.orgB);
  await sharing().shareWithOrganization(c.id, f.orgB);
  const [hidden] = await sharing("outsider", f.orgB).listConversations();
  expect(hidden).toMatchObject({
    id: c.id,
    accessible: false,
    participantCount: null,
    partnerOrganizationName: "A",
  });
  expect(JSON.stringify(hidden)).not.toMatch(/Alice|Bob/);
});

test("a partner admin who cannot open a private shared channel does not see its name", async () => {
  const c = await channel(true, "Acquisition plan");
  await connectOrganizations(f.db, f.orgA, f.orgB);
  await sharing().shareWithOrganization(c.id, f.orgB);
  await host().addMembers(c.id, ["bob@example.com"]);
  const [hidden] = await sharing("outsider", f.orgB).listConversations();
  expect(hidden).toMatchObject({
    id: c.id,
    kind: "channel",
    accessible: false,
    name: null,
    displayName: null,
    participantCount: null,
    partnerOrganizationName: "A",
    status: "connected",
  });
  expect(JSON.stringify(hidden)).not.toMatch(/Acquisition|Alice|Bob/);
  await host().addMembers(c.id, ["outside@example.com"]);
  expect((await sharing("outsider", f.orgB).listConversations())[0]).toMatchObject({
    accessible: true,
    displayName: "Acquisition plan",
  });
  expect((await sharing().listConversations())[0]).toMatchObject({
    displayName: "Acquisition plan",
  });
});
