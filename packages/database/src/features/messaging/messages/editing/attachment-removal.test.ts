import { RepositoryContext } from "../../../../core/repository-context";
import { storedFiles } from "../../../../core/storage/schema";
import { AccessDeniedError } from "../../../../errors";
import { setupDatabase } from "../../../../testing/database/database";
import { backendOf, untilBlockedBy } from "../../../../testing/locks";
import { rejection } from "../../../../testing/rejection";
import { messageAttachments } from "../../../files/schema";
import { messagingMessages } from "../../schema";
import { createMessagingService } from "../../service";
import { removeMessageAttachments } from "./attachment-removal";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("an attachment removal racing a message's channel move rejects and rolls back the whole selection", async () => {
  const alice = f.messaging("alice");
  const source = await alice.createConversation({ kind: "channel", name: "source" });
  const destination = await alice.createConversation({ kind: "channel", name: "destination" });
  const files = [crypto.randomUUID(), crypto.randomUUID()];
  await f.db.insert(storedFiles).values(
    files.map<typeof storedFiles.$inferInsert>((id) => ({
      id,
      organizationId: f.orgA,
      uploadedBy: "alice",
      purpose: "file",
      filename: "notes.txt",
      contentType: "text/plain",
      size: 5,
      sha256: "abc",
      objectKey: `objects/test/${id}`,
    })),
  );
  const first = await alice.sendMessage(source.id, "Keep this attachment", undefined, undefined, [
    files[0]!,
  ]);
  const second = await alice.sendMessage(source.id, "Move this message", undefined, undefined, [
    files[1]!,
  ]);
  const selected = [first, second].map((message) => ({
    messageId: message.id,
    attachmentId: message.attachments[0]!.id,
    filename: message.attachments[0]!.filename,
  }));
  const held = Promise.withResolvers<number>();
  const release = Promise.withResolvers<void>();
  const moving = f.db.transaction(async (tx) => {
    await createMessagingService(tx, { userId: "alice", organizationId: f.orgA }).moveThread(
      second.id,
      destination.id,
    );
    held.resolve(await backendOf(tx));
    await release.promise;
  });
  let removed: Promise<Error> | undefined;
  try {
    const holder = await held.promise;
    removed = rejection(
      f.db.transaction((tx) =>
        removeMessageAttachments(
          new RepositoryContext(tx, { organizationId: f.orgA, actorEntityId: f.alice }),
          { userId: "alice", organizationId: f.orgA },
          selected,
        ),
      ),
    );
    await untilBlockedBy(holder, removed);
  } finally {
    release.resolve();
    await moving;
  }
  expect(await removed).toBeInstanceOf(AccessDeniedError);
  const attachments = await f.db.select({ id: messageAttachments.id }).from(messageAttachments);
  expect(new Set(attachments.map((row) => row.id))).toEqual(
    new Set(selected.map((item) => item.attachmentId)),
  );
  const [unchanged] = await f.db
    .select({ editedAt: messagingMessages.editedAt })
    .from(messagingMessages)
    .where(eq(messagingMessages.id, first.id));
  expect(unchanged?.editedAt).toBeNull();
  expect((await alice.listMessages(destination.id))[0]?.id).toBe(second.id);
});
