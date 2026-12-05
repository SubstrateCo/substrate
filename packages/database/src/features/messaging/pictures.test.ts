import { user } from "../../schema";
import { setupDatabase } from "../../testing/database/database";
import { createStorageRepository } from "../../trusted";
import { messagingParticipants } from "./schema";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const fixture = setupDatabase();
const service = fixture.messaging;
const picture = `/api/v1/files/pictures/avatar/alice?v=${crypto.randomUUID()}`;

test("people in a shared cross-org conversation see each other's pictures until one leaves", async () => {
  await fixture.verifyEmails();
  await fixture.db.update(user).set({ image: picture }).where(eq(user.id, "alice"));
  const storage = createStorageRepository(fixture.db);
  const outsider = { userId: "outsider", organizationId: fixture.orgB };
  expect(await storage.canReadPicture(outsider, "avatar", "alice")).toBe(false);

  const dm = await service("alice").createConversation({
    kind: "dm",
    emails: ["outside@example.com"],
  });
  await service("alice").sendMessage(dm.id, "Hello");
  const chat = service("outsider", fixture.orgB);
  expect(await storage.canReadPicture(outsider, "avatar", "alice")).toBe(true);
  expect(await chat.listMessages(dm.id)).toMatchObject([{ authorImage: picture }]);
  const [conversation] = await chat.listConversations();
  expect(conversation!.members.find((row) => row.userId === "alice")).toMatchObject({
    image: picture,
  });
  expect(await chat.getProfile(dm.id, fixture.alice)).toMatchObject({
    external: true,
    image: picture,
  });

  await fixture.db
    .update(messagingParticipants)
    .set({ leftAt: new Date() })
    .where(
      and(
        eq(messagingParticipants.conversationId, dm.id),
        eq(messagingParticipants.actorEntityId, fixture.alice),
      ),
    );
  expect(await storage.canReadPicture(outsider, "avatar", "alice")).toBe(false);
  expect(await chat.getProfile(dm.id, fixture.alice)).toMatchObject({ image: null });
});
