import { AccessDeniedError, ValidationError, postgresErrorCode } from "../../errors";
import { createMessagingService } from "../../features/messaging/service";
import { claimSharingMail } from "../../features/messaging/sharing/committed";
import { readSharingInvitation } from "../../features/messaging/sharing/invitations";
import { createSharingService } from "../../features/messaging/sharing/service";
import { createRepositories } from "../../repositories";
import { member, messagingConnections, organization, user } from "../../schema";
import { setupDatabase } from "../../testing/database/database";
import { raceCommit } from "../../testing/locks";
import { rejection } from "../../testing/rejection";
import { connectedOrganizations, organizationPair } from "./access";
import { acceptConnectionInvitation } from "./invitations";
import { claimConnectionMail } from "./mail";
import { connectionRepository } from "./repository";
import { connectionInvitations, organizationConnections } from "./schema";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();
const scope = (userId = "alice", organizationId = f.orgA) => ({ userId, organizationId });
const connections = (userId = "alice", organizationId = f.orgA) =>
  connectionRepository(f.db, scope(userId, organizationId));
const sharing = (userId = "alice", organizationId = f.orgA) =>
  createSharingService(f.db, scope(userId, organizationId));
const messages = (userId = "alice", organizationId = f.orgA) =>
  createMessagingService(f.db, scope(userId, organizationId));

test.each([0, 99])("concurrent invitations with %i existing addresses", async (count) => {
  if (count)
    await f.db.insert(connectionInvitations).values(
      Array.from({ length: count }, (_, i) => ({
        organizationId: f.orgA,
        inviterId: "alice",
        email: `${i}@example.com`,
        expiresAt: new Date(Date.now() + 60_000),
      })),
    );
  const second = raceCommit(
    (tx) => connectionRepository(tx, scope()).invite("Partner@example.com"),
    () => connections().invite(count ? "other@example.com" : "partner@example.com"),
  );
  if (count) expect(await rejection(second)).toBeInstanceOf(ValidationError);
  else await second;
  const pending = await f.db
    .select()
    .from(connectionInvitations)
    .where(eq(connectionInvitations.status, "pending"));
  expect(pending).toHaveLength(count + 1);
  expect(pending.filter((row) => row.email === "partner@example.com")).toHaveLength(1);
});

async function connect() {
  const invite = await connections().invite("outside@example.com");
  await acceptConnectionInvitation(f.db, scope("outsider", f.orgB), invite.id);
  return (await connections().list()).connections[0]!;
}

test("only human admins establish organization connections; connecting shares no messages", async () => {
  expect(await rejection(connections("bob").invite("outside@example.com"))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(
    await rejection(
      connectionRepository(f.db, { ...scope(), actorEntityId: f.alice }).invite(
        "outside@example.com",
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  const channel = await messages().createConversation({
    kind: "channel",
    name: "Private",
    private: true,
  });
  await connect();
  expect(await messages("outsider", f.orgB).listConversations()).toEqual([]);
  expect(await rejection(messages("outsider", f.orgB).listMessages(channel.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect((await connections("outsider", f.orgB).list()).connections).toMatchObject([
    { partnerOrganizationId: f.orgA, approval: "active" },
  ]);
});

test("retrying an accepted invitation requires an active connection", async () => {
  const invite = await connections().invite("outside@example.com");
  const accept = () => acceptConnectionInvitation(f.db, scope("outsider", f.orgB), invite.id);
  await accept();
  expect(await accept()).toMatchObject({ status: "accepted", organizationId: f.orgB });
  const [connection] = (await connections().list()).connections;
  await connections().disconnect(connection!.id);
  expect(await rejection(accept())).toBeInstanceOf(ValidationError);
});

test("email recipients can request approval but cannot approve their organization", async () => {
  await f.db
    .insert(member)
    .values({ id: "bob-b", userId: "bob", organizationId: f.orgB, role: "member" });
  const invite = await connections().invite("bob@example.com");
  expect(await acceptConnectionInvitation(f.db, scope("bob", f.orgB), invite.id)).toMatchObject({
    status: "approval-required",
  });
  expect(await f.db.select().from(organizationConnections)).toEqual([]);
  expect((await connections("outsider", f.orgB).list()).invitations).toMatchObject([
    { id: invite.id, incoming: true },
  ]);
  await acceptConnectionInvitation(f.db, scope("outsider", f.orgB), invite.id);
  expect((await connections().list()).connections).toMatchObject([{ approval: "active" }]);
});

test("a bound invitation does not follow a reassigned email into another workspace", async () => {
  const third = "org-c";
  await f.db.insert(organization).values({ id: third, name: "C", slug: "c" });
  await f.db.insert(member).values([
    { id: "bob-c", userId: "bob", organizationId: third, role: "member" },
    { id: "bob-b", userId: "bob", organizationId: f.orgB, role: "admin" },
  ]);
  const invite = await connections().invite("bob@example.com");
  const inbox = connections("bob", f.orgB);
  expect((await inbox.list()).invitations).toMatchObject([{ id: invite.id }]);
  await acceptConnectionInvitation(f.db, scope("bob", third), invite.id);
  await f.db.update(user).set({ email: "new@example.com" }).where(eq(user.id, "bob"));
  await f.db.update(user).set({ email: "bob@example.com" }).where(eq(user.id, "outsider"));
  expect((await connections("outsider", f.orgB).list()).invitations).toEqual([]);
  expect((await inbox.list()).invitations).toMatchObject([{ id: invite.id }]);
  expect(await claimConnectionMail(f.db)).toBeNull();
  const alice = await createRepositories(f.db).forSession(scope());
  const { hints } = await alice.connections.revoke(invite.id);
  expect(hints).toContainEqual({ audience: ["user", "bob"], domain: "access" });
  expect(hints).not.toContainEqual({ audience: ["user", "outsider"], domain: "access" });
});

test("a pending invitation hints only admins and its recipient; acceptance hints both workspaces", async () => {
  const access = <const A extends readonly string[]>(audience: A) =>
    ({ audience, domain: "access" }) as const;
  const alice = await createRepositories(f.db).forSession(scope());
  // Bob is a member of the inviting workspace but not an admin: nothing he sees changes.
  const invited = await alice.connections.invite("outside@example.com");
  expect(invited.hints).toEqual([access(["actor", f.orgA, f.alice]), access(["user", "outsider"])]);
  const accepted = await createRepositories(f.db)
    .forSession(scope("outsider", f.orgB))
    .then((outsider) => outsider.sharing.accept(invited.result.id));
  expect(accepted.hints).toEqual(
    expect.arrayContaining([
      access(["organization", f.orgA]),
      access(["organization", f.orgB]),
      access(["user", "outsider"]),
    ]),
  );
});

test("a channel is shared only with a connected partner, takes effect at once, and sends no email", async () => {
  const channel = await messages().createConversation({
    kind: "channel",
    name: "Shared",
    private: false,
  });
  expect(await rejection(sharing().shareWithOrganization(channel.id, f.orgB))).toBeInstanceOf(
    AccessDeniedError,
  );
  await connect();
  const shared = await createRepositories(f.db)
    .forSession(scope())
    .then((repositories) => repositories.sharing.shareWithOrganization(channel.id, f.orgB));
  expect(shared.mail).toBeUndefined();
  expect(await claimSharingMail(f.db)).toEqual({ result: null, hints: [] });
  await messages().sendMessage(channel.id, "Shared at once");
  expect(await messages("outsider", f.orgB).listMessages(channel.id)).toMatchObject([
    { body: "Shared at once" },
  ]);
});

async function shareWithOutsider(name: string) {
  const channel = await messages().createConversation({ kind: "channel", name, private: true });
  await sharing().shareWithOrganization(channel.id, f.orgB);
  await messages().addMembers(channel.id, ["outside@example.com"]);
  return channel;
}

test("removing a channel share keeps the connection; a global disconnect removes all shares", async () => {
  const connection = await connect();
  const first = await shareWithOutsider("First");
  const second = await shareWithOutsider("Second");
  await sharing().disconnect(first.id, f.orgB);
  expect((await connections().list()).connections[0]!.disconnectedAt).toBeNull();
  const repositories = await createRepositories(f.db).forSession(scope());
  await repositories.connections.disconnect(connection.id);
  for (const channel of [first, second])
    expect(await rejection(messages("outsider", f.orgB).listMessages(channel.id))).toBeInstanceOf(
      AccessDeniedError,
    );
  expect(await rejection(sharing().shareWithOrganization(first.id, f.orgB))).toBeInstanceOf(
    AccessDeniedError,
  );
  await connect();
  expect(await rejection(messages("outsider", f.orgB).listMessages(second.id))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("an unrelated member cannot read or accept connection invitations; stale invitations cannot reconnect", async () => {
  const invite = await connections().invite("outside@example.com");
  expect(await rejection(readSharingInvitation(f.db, "bob", invite.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(acceptConnectionInvitation(f.db, scope("bob"), invite.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  await connections().revoke(invite.id);
  expect(
    await rejection(acceptConnectionInvitation(f.db, scope("outsider", f.orgB), invite.id)),
  ).toBeInstanceOf(ValidationError);
  expect(
    (
      await f.db.select().from(connectionInvitations).where(eq(connectionInvitations.id, invite.id))
    )[0]!.status,
  ).toBe("revoked");
});

test("a legacy limited connection is not listed, cannot be disconnected, and approves no channel shares", async () => {
  const [limited] = await f.db
    .insert(organizationConnections)
    .values({ ...organizationPair(f.orgA, f.orgB), approval: "limited" })
    .returning();
  expect((await connections().list()).connections).toEqual([]);
  const repositories = await createRepositories(f.db).forSession(scope());
  expect(await rejection(repositories.connections.disconnect(limited!.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  const channel = await messages().createConversation({
    kind: "channel",
    name: "Not shared",
    private: true,
  });
  expect(await rejection(sharing().shareWithOrganization(channel.id, f.orgB))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("a pending invitation issued before disconnect cannot reconnect, even if its recipient organization was not bound", async () => {
  const connection = await connect();
  const old = await connections().invite("outside@example.com");
  const repositories = await createRepositories(f.db).forSession(scope());
  await repositories.connections.disconnect(connection.id);
  expect(
    await rejection(acceptConnectionInvitation(f.db, scope("outsider", f.orgB), old.id)),
  ).toBeInstanceOf(ValidationError);
  expect(
    (
      await f.db.select().from(connectionInvitations).where(eq(connectionInvitations.id, old.id))
    )[0]!.status,
  ).toBe("revoked");
  expect((await connections().list()).connections[0]!.disconnectedAt).not.toBeNull();
});

test("the sharing boundary rejects self-connections, duplicate pairs, mismatched hosts, and unrelated organization pairs", async () => {
  const connection = await connect();
  const invalidSelf = await rejection(
    f.db
      .insert(organizationConnections)
      .values({ organizationId: f.orgA, partnerOrganizationId: f.orgA, approval: "active" }),
  );
  expect(postgresErrorCode(invalidSelf)).toBe("23514");
  const duplicate = await rejection(
    f.db
      .insert(organizationConnections)
      .values({ organizationId: f.orgA, partnerOrganizationId: f.orgB, approval: "active" }),
  );
  expect(postgresErrorCode(duplicate)).toBe("23505");
  const channel = await messages().createConversation({
    kind: "channel",
    name: "Boundary",
    private: true,
  });
  const mismatched = await rejection(
    f.db.insert(messagingConnections).values({
      conversationId: channel.id,
      hostOrganizationId: f.orgB,
      organizationId: f.orgA,
    }),
  );
  expect(postgresErrorCode(mismatched)).toBe("23503");
  await f.db.delete(organizationConnections).where(eq(organizationConnections.id, connection.id));
  const unrelated = await rejection(
    f.db.insert(messagingConnections).values({
      conversationId: channel.id,
      hostOrganizationId: f.orgA,
      organizationId: f.orgB,
    }),
  );
  expect(postgresErrorCode(unrelated)).toBe("23503");
});

test("disconnecting from either side is atomic with message access", async () => {
  const connection = await connect();
  const channel = await shareWithOutsider("Atomic");
  const repositories = await createRepositories(f.db).forSession(scope("outsider", f.orgB));
  const failure = new Error("Abort disconnect");
  expect(
    await rejection(
      repositories.transaction(async (tx) => {
        await tx.connections.disconnect(connection.id);
        throw failure;
      }),
    ),
  ).toBe(failure);
  expect((await connections().list()).connections[0]!.disconnectedAt).toBeNull();
  expect(await messages("outsider", f.orgB).listMessages(channel.id)).toEqual([]);
  await repositories.connections.disconnect(connection.id);
  expect(await rejection(messages("outsider", f.orgB).listMessages(channel.id))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("a new invitation can reconnect within the same millisecond as a disconnect", async () => {
  const connection = await connect();
  await connections().disconnect(connection.id);
  const invite = await connections().invite("outside@example.com");
  await f.db
    .update(organizationConnections)
    .set({ disconnectedAt: sql`timestamp with time zone '2026-01-01 00:00:00.000100+00'` })
    .where(eq(organizationConnections.id, connection.id));
  await f.db
    .update(connectionInvitations)
    .set({ createdAt: sql`timestamp with time zone '2026-01-01 00:00:00.000200+00'` })
    .where(eq(connectionInvitations.id, invite.id));
  await acceptConnectionInvitation(f.db, scope("outsider", f.orgB), invite.id);
  expect((await connections().list()).connections[0]!.disconnectedAt).toBeNull();
});

test("an invitation to a previously unknown email cannot bypass a later global disconnect", async () => {
  const connection = await connect();
  const old = await connections().invite("future@example.com");
  const repositories = await createRepositories(f.db).forSession(scope());
  await repositories.connections.disconnect(connection.id);
  await f.db.update(user).set({ email: "future@example.com" }).where(eq(user.id, "outsider"));
  expect(
    await rejection(acceptConnectionInvitation(f.db, scope("outsider", f.orgB), old.id)),
  ).toBeInstanceOf(ValidationError);
  expect(
    (
      await f.db.select().from(connectionInvitations).where(eq(connectionInvitations.id, old.id))
    )[0]!.status,
  ).toBe("pending");
  expect((await connections().list()).connections[0]!.disconnectedAt).not.toBeNull();
});

test("mixed-case organization IDs use the same canonical pair in queries and channel foreign keys", async () => {
  const partner = "Z-partner";
  await f.db.insert(organization).values({ id: partner, name: "Z", slug: "z-partner" });
  await f.db
    .insert(organizationConnections)
    .values({ ...organizationPair(f.orgA, partner), approval: "active" });
  for (const [a, b] of [
    [f.orgA, partner],
    [partner, f.orgA],
  ]) {
    const [connection] = await f.db
      .select()
      .from(organizationConnections)
      .where(connectedOrganizations(a!, b!));
    expect(connection).toMatchObject({ organizationId: partner, partnerOrganizationId: f.orgA });
  }
  const channel = await messages().createConversation({
    kind: "channel",
    name: "Case boundary",
    private: true,
  });
  await f.db.insert(messagingConnections).values({
    hostOrganizationId: f.orgA,
    conversationId: channel.id,
    organizationId: partner,
  });
  expect((await f.db.select().from(messagingConnections))[0]).toMatchObject({
    connectionOrganizationId: partner,
    connectionPartnerOrganizationId: f.orgA,
  });
});

test("disconnecting one pair keeps invitations and shares with a different organization, even when a person belongs to both", async () => {
  const connection = await connect();
  const third = "org-c";
  await f.db.insert(organization).values({ id: third, name: "C", slug: "c" });
  await f.db.insert(member).values([
    { id: "outsider-c", userId: "outsider", organizationId: third, role: "owner" },
    { id: "bob-c", userId: "bob", organizationId: third, role: "member" },
    { id: "bob-b", userId: "bob", organizationId: f.orgB, role: "member" },
  ]);
  const approved = await connections().invite("outside@example.com");
  await acceptConnectionInvitation(f.db, scope("outsider", third), approved.id);
  const pending = await connections().invite("bob@example.com");
  await acceptConnectionInvitation(f.db, scope("bob", third), pending.id);
  const channel = await messages().createConversation({
    kind: "channel",
    name: "C only",
    private: true,
  });
  await sharing().shareWithOrganization(channel.id, third);
  const repositories = await createRepositories(f.db).forSession(scope());
  await repositories.connections.disconnect(connection.id);
  expect(
    (
      await f.db
        .select()
        .from(connectionInvitations)
        .where(eq(connectionInvitations.id, pending.id))
    )[0]!.status,
  ).toBe("pending");
  await messages().addMembers(channel.id, ["outside@example.com"]);
  expect(await messages("outsider", third).listMessages(channel.id)).toEqual([]);
});
