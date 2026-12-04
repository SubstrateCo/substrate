import { AccessDeniedError, ValidationError, postgresErrorCode } from "../../errors";
import { createMessagingService } from "../../features/messaging/service";
import { readSharingInvitation } from "../../features/messaging/sharing/invitations";
import { claimSharingMail } from "../../features/messaging/sharing/mail";
import { createSharingService } from "../../features/messaging/sharing/service";
import { createRepositories } from "../../repositories";
import {
  member,
  messagingConnections,
  messagingInvitations,
  organization,
  user,
} from "../../schema";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { connectedOrganizations, organizationPair } from "./access";
import { acceptConnectionInvitation } from "./invitations";
import { connectionRepository } from "./repository";
import { connectionInvitations, organizationConnections } from "./schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const scope = (userId = "alice", organizationId = f.orgA) => ({ userId, organizationId });
const connections = (userId = "alice", organizationId = f.orgA) =>
  connectionRepository(f.db, scope(userId, organizationId));
const sharing = (userId = "alice", organizationId = f.orgA) =>
  createSharingService(f.db, scope(userId, organizationId));
const messages = (userId = "alice", organizationId = f.orgA) =>
  createMessagingService(f.db, scope(userId, organizationId));

async function connect() {
  await f.verifyEmails();
  const invite = await connections().invite("outside@example.com");
  await acceptConnectionInvitation(f.db, scope("outsider", f.orgB), invite.id);
  return (await connections().list()).connections[0]!;
}

test("only human admins establish organization connections; connecting shares no messages", async () => {
  await f.verifyEmails();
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

test("email recipients can request approval but cannot approve their organization", async () => {
  await f.verifyEmails();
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

test("a channel needs a connected partner and separate history consent; requests do not send email", async () => {
  await f.verifyEmails();
  const channel = await messages().createConversation({
    kind: "channel",
    name: "Shared",
    private: true,
  });
  expect(await rejection(sharing().shareWithOrganization(channel.id, f.orgB, true))).toBeInstanceOf(
    AccessDeniedError,
  );
  await connect();
  expect(
    await rejection(sharing().shareWithOrganization(channel.id, f.orgB, false)),
  ).toBeInstanceOf(ValidationError);
  const request = await sharing().shareWithOrganization(channel.id, f.orgB, true);
  expect(await rejection(messages("outsider", f.orgB).listMessages(channel.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect((await sharing("outsider", f.orgB).inbox()).map((row) => row.id)).toContain(request.id);
  expect(await claimSharingMail(f.db)).toBeNull();
  await sharing("outsider", f.orgB).accept(request.id, true);
  await messages().sendMessage(channel.id, "Shared explicitly");
  expect(await messages("outsider", f.orgB).listMessages(channel.id)).toMatchObject([
    { body: "Shared explicitly" },
  ]);
  await f.db.insert(member).values({ id: "bob-b", userId: "bob", organizationId: f.orgB });
  expect(await rejection(messages("bob", f.orgB).listMessages(channel.id))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("removing a channel share keeps the connection; a global disconnect removes all shares and pending requests", async () => {
  const connection = await connect();
  const first = await messages().createConversation({
    kind: "channel",
    name: "First",
    private: true,
  });
  const second = await messages().createConversation({
    kind: "channel",
    name: "Second",
    private: true,
  });
  for (const channel of [first, second]) {
    const request = await sharing().shareWithOrganization(channel.id, f.orgB, true);
    await sharing("outsider", f.orgB).accept(request.id, true);
  }
  await sharing().disconnect(first.id, f.orgB);
  expect((await connections().list()).connections[0]!.disconnectedAt).toBeNull();
  const pending = await sharing().shareWithOrganization(first.id, f.orgB, true);
  const repositories = await createRepositories(f.db).forSession(scope());
  await repositories.connections.disconnect(connection.id);
  for (const channel of [first, second])
    expect(await rejection(messages("outsider", f.orgB).listMessages(channel.id))).toBeInstanceOf(
      AccessDeniedError,
    );
  expect(await rejection(sharing("outsider", f.orgB).accept(pending.id, true))).toBeInstanceOf(
    ValidationError,
  );
  expect(await rejection(sharing().shareWithOrganization(first.id, f.orgB, true))).toBeInstanceOf(
    AccessDeniedError,
  );
  await connect();
  expect(await rejection(messages("outsider", f.orgB).listMessages(second.id))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("an unrelated member cannot read or accept connection invitations; stale invitations cannot reconnect", async () => {
  await f.verifyEmails();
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

test("legacy personal consent preserves that conversation without approving new channel shares", async () => {
  await f.verifyEmails();
  const dm = await messages().createConversation({
    kind: "dm",
    emails: ["outside@example.com"],
    shareHistory: true,
  });
  const [invite] = await f.db.select().from(messagingInvitations);
  await sharing("outsider", f.orgB).accept(invite!.id, true);
  expect((await connections().list()).connections).toEqual([]);
  expect(await f.db.select().from(organizationConnections)).toMatchObject([
    { approval: "limited" },
  ]);
  const [limited] = await f.db.select().from(organizationConnections);
  const repositories = await createRepositories(f.db).forSession(scope());
  expect(await rejection(repositories.connections.disconnect(limited!.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await messages("outsider", f.orgB).listConversations()).toMatchObject([{ id: dm.id }]);
  const channel = await messages().createConversation({
    kind: "channel",
    name: "Not shared",
    private: true,
  });
  expect(await rejection(sharing().shareWithOrganization(channel.id, f.orgB, true))).toBeInstanceOf(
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
      approvedBy: "outsider",
    }),
  );
  expect(postgresErrorCode(mismatched)).toBe("23503");
  await f.db.delete(organizationConnections).where(eq(organizationConnections.id, connection.id));
  const unrelated = await rejection(
    f.db.insert(messagingConnections).values({
      conversationId: channel.id,
      hostOrganizationId: f.orgA,
      organizationId: f.orgB,
      approvedBy: "outsider",
    }),
  );
  expect(postgresErrorCode(unrelated)).toBe("23503");
});

test("disconnecting from either side is atomic with message access and pending requests", async () => {
  const connection = await connect();
  const channel = await messages().createConversation({
    kind: "channel",
    name: "Atomic",
    private: true,
  });
  const request = await sharing().shareWithOrganization(channel.id, f.orgB, true);
  await sharing("outsider", f.orgB).accept(request.id, true);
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
  await f.verifyEmails();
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
    approvedBy: "alice",
  });
  expect((await f.db.select().from(messagingConnections))[0]).toMatchObject({
    connectionOrganizationId: partner,
    connectionPartnerOrganizationId: f.orgA,
  });
});

test("disconnecting one pair keeps requests bound to a different organization, even when the recipient belongs to both", async () => {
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
  const request = await sharing().shareWithOrganization(channel.id, third, true);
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
  expect(
    (
      await f.db.select().from(messagingInvitations).where(eq(messagingInvitations.id, request.id))
    )[0]!.status,
  ).toBe("pending");
  expect(await sharing("outsider", third).accept(request.id, true)).toMatchObject({
    status: "accepted",
  });
});
