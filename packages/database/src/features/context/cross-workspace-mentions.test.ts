import { ensureHumanActor } from "../../core/actors/provisioning/provisioning";
import { AccessDeniedError } from "../../errors";
import { actors, entities, member, notifications, user } from "../../schema";
import { setupDatabase } from "../../testing/database/database";
import { connectOrganizations } from "../../testing/messaging";
import { rejection } from "../../testing/rejection";
import { messagingParticipants } from "../messaging/schema";
import { createMessagingService } from "../messaging/service";
import { createSharingService } from "../messaging/sharing/service";
import { createContextService } from "./service";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const alicePicture = "/api/v1/files/pictures/avatar/alice?v=00000000-0000-4000-8000-000000000001";
const outsiderPicture =
  "/api/v1/files/pictures/avatar/outsider?v=00000000-0000-4000-8000-000000000002";

async function setup(privateChannel: boolean) {
  await f.verifyEmails();
  await f.db.update(user).set({ image: alicePicture }).where(eq(user.id, "alice"));
  await f.db.update(user).set({ image: outsiderPicture }).where(eq(user.id, "outsider"));
  const hostScope = { userId: "alice", organizationId: f.orgA };
  const partnerScope = { userId: "outsider", organizationId: f.orgB };
  const host = createMessagingService(f.db, hostScope);
  const partner = createMessagingService(f.db, partnerScope);
  const sharing = createSharingService(f.db, hostScope);
  const channel = await host.createConversation({
    kind: "channel",
    name: "Shared mentions",
    private: privateChannel,
  });
  await connectOrganizations(f.db, f.orgA, f.orgB);
  await sharing.shareWithOrganization(channel.id, f.orgB);
  const hostContext = createContextService(f.db, hostScope);
  const partnerContext = createContextService(f.db, partnerScope);
  const search = (context = hostContext) =>
    context.search({ kind: "person", query: "", conversationId: channel.id });
  const accept = () => host.addMembers(channel.id, ["outside@example.com"]);
  return { host, partner, sharing, channel, hostContext, partnerContext, search, accept };
}

for (const privateChannel of [false, true]) {
  test(`cross-workspace mentions and pictures resolve in both directions in a ${privateChannel ? "private" : "public"} channel without exposing other workspace members`, async () => {
    const s = await setup(privateChannel);
    await f.db.insert(member).values({ id: "bob-b", userId: "bob", organizationId: f.orgB });
    const bobB = await ensureHumanActor(f.db, { userId: "bob", organizationId: f.orgB });
    expect((await s.search()).map((person) => person.id)).not.toContain(f.outsider);
    expect(
      await rejection(s.host.sendMessage(s.channel.id, `@[person:${f.outsider}]`)),
    ).toBeInstanceOf(AccessDeniedError);
    await f.db.insert(messagingParticipants).values({
      conversationId: s.channel.id,
      organizationId: f.orgB,
      actorEntityId: f.outsider,
      actorType: "human",
    });
    expect((await s.search()).map((person) => person.id)).not.toContain(f.outsider);
    expect(
      await rejection(s.host.sendMessage(s.channel.id, `@[person:${f.outsider}]`)),
    ).toBeInstanceOf(AccessDeniedError);
    await s.accept();
    const hostResults = await s.search();
    const partnerResults = await s.search(s.partnerContext);
    expect(hostResults.find((person) => person.id === f.outsider)?.image).toBe(outsiderPicture);
    expect(partnerResults.find((person) => person.id === f.alice)?.image).toBe(alicePicture);
    const hostPeople = hostResults.map((person) => person.id);
    const partnerPeople = partnerResults.map((person) => person.id);
    expect(hostPeople).toContain(f.outsider);
    expect(hostPeople).not.toContain(bobB.entityId);
    expect(partnerPeople).toContain(f.alice);
    expect(partnerPeople).not.toContain(f.bob);
    expect(
      await rejection(s.partner.sendMessage(s.channel.id, `@[person:${f.bob}]`)),
    ).toBeInstanceOf(AccessDeniedError);
    expect(
      await rejection(s.host.sendMessage(s.channel.id, `@[person:${bobB.entityId}]`)),
    ).toBeInstanceOf(AccessDeniedError);
    for (const [sender, targetId, name] of [
      [s.host, f.outsider, "Outsider"],
      [s.partner, f.alice, "Alice"],
    ] as const) {
      const sent = await sender.sendMessage(s.channel.id, `Hello @[person:${targetId}]`);
      expect(
        (await f.db.select().from(notifications).where(eq(notifications.messageId, sent.id))).map(
          (notice) => ({ actorId: notice.recipientActorEntityId, kind: notice.kind }),
        ),
      ).toEqual([{ actorId: targetId, kind: "mention" }]);
      for (const context of [s.hostContext, s.partnerContext]) {
        expect((await context.messagePage([sent.id]))[0]!.people).toEqual([{ id: targetId, name }]);
      }
    }
  });
}

for (const revoke of [
  "remove",
  "disconnect",
  "leave",
  "disable",
  "delete",
  "membership",
] as const) {
  test(`${revoke} revokes external mention search, sending and name resolution`, async () => {
    const s = await setup(false);
    await s.accept();
    const sent = await s.host.sendMessage(s.channel.id, `@[person:${f.outsider}]`);
    if (revoke === "remove") await s.sharing.remove(s.channel.id, f.outsider);
    else if (revoke === "disconnect") await s.sharing.disconnect(s.channel.id, f.orgB);
    else if (revoke === "leave") await s.partner.leaveConversation(s.channel.id);
    else if (revoke === "disable")
      await f.db
        .update(actors)
        .set({ disabledAt: new Date() })
        .where(eq(actors.entityId, f.outsider));
    else if (revoke === "delete")
      await f.db
        .update(entities)
        .set({ deletedAt: new Date() })
        .where(eq(entities.entityId, f.outsider));
    else await f.db.delete(member).where(eq(member.id, "outsider-b"));
    expect((await s.search()).map((person) => person.id)).not.toContain(f.outsider);
    expect(
      await rejection(s.host.sendMessage(s.channel.id, `@[person:${f.outsider}]`)),
    ).toBeInstanceOf(AccessDeniedError);
    expect((await s.hostContext.messagePage([sent.id]))[0]!.people).toEqual([]);
  });
}
