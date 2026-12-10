import { workspaceContext } from "../../../core/session/workspace";
import { storedFiles } from "../../../core/storage/schema";
import { AccessDeniedError } from "../../../errors";
import { createRepositories } from "../../../repositories";
import { setupDatabase } from "../../../testing/database/database";
import { explainAnalyze } from "../../../testing/plans";
import { pageStatement, recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { messageAttachments } from "../../files/schema";
import { messagingMessages } from "../schema";
import { createMessagingRepository } from "../service";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("discussion preview hydrates only the newest five roots and leaves full history at fifty", async () => {
  await f.verifyEmails();
  const service = f.messaging("alice");
  const conversation = await service.createConversation({
    kind: "channel",
    name: "Bounded preview",
    private: true,
  });
  const roots = await f.db
    .insert(messagingMessages)
    .values(
      Array.from({ length: 65 }, (_, index) => ({
        conversationId: conversation.id,
        authorActorEntityId: f.alice,
        authorOrganizationId: f.orgA,
        body: `Root ${index} @[person:${f.alice}] ${"body ".repeat(200)}`,
        createdAt: new Date("2026-11-05T12:00:00Z"),
      })),
    )
    .returning();
  roots.sort((a, b) => a.id.localeCompare(b.id));
  const newest = roots.at(-1)!;
  const [file] = await f.db
    .insert(storedFiles)
    .values({
      id: crypto.randomUUID(),
      organizationId: f.orgA,
      uploadedBy: "alice",
      purpose: "file",
      filename: "preview.txt",
      contentType: "text/plain",
      size: 6,
      objectKey: crypto.randomUUID(),
      sha256: "a".repeat(64),
    })
    .returning();
  await f.db.insert(messageAttachments).values({
    conversationId: conversation.id,
    messageId: newest.id,
    fileOrganizationId: f.orgA,
    fileId: file!.id,
    addedByActorEntityId: f.alice,
    position: 0,
  });
  await service.sendMessage(conversation.id, "A newer reply is not a preview root", newest.id);
  const full = await service.listMessages(conversation.id);
  const scope = { userId: "alice", organizationId: f.orgA };
  const resolved = await workspaceContext(f.db, scope);
  const recorded = recordQueries();
  const preview = await createMessagingRepository(recorded.db, scope, resolved).listMessagePreview(
    conversation.id,
  );
  const statement = pageStatement(recorded, "messaging_messages");
  const plan = await explainAnalyze(statement.query, statement.parameters);
  expect(plan["Actual Rows"] * plan["Actual Loops"]).toBe(5);
  expect(preview).toHaveLength(5);
  expect(preview).toEqual(full.slice(-5));
  expect(preview.map((message) => message.id)).toEqual(roots.slice(-5).map((root) => root.id));
  expect(preview.at(-1)?.replyCount).toBe(1);
  expect(preview.at(-1)?.authorName).toBe("Alice");
  expect(preview.at(-1)?.body).toContain(`@[person:${f.alice}]`);
  expect(preview.at(-1)?.attachments).toMatchObject([{ filename: "preview.txt" }]);
  expect(full).toHaveLength(50);
  const repositories = await createRepositories(f.db).forSession(scope);
  expect(await repositories.messaging.listMessagePreview(conversation.id)).toEqual(preview);
  console.log(
    JSON.stringify({
      discussionPreview: {
        fullRows: full.length,
        previewRows: preview.length,
        fullJsonBytes: Buffer.byteLength(JSON.stringify(full)),
        previewJsonBytes: Buffer.byteLength(JSON.stringify(preview)),
      },
    }),
  );
  await service.editMessage(newest.id, "Edited body");
  expect((await service.listMessagePreview(conversation.id)).at(-1)?.body).toBe("Edited body");
  await service.deleteMessage(newest.id);
  const deleted = (await service.listMessagePreview(conversation.id)).at(-1);
  expect(deleted).toMatchObject({ id: newest.id, body: "" });
  expect(deleted?.deletedAt).not.toBeNull();
  expect(await rejection(f.messaging("bob").listMessagePreview(conversation.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(
    await rejection(f.messaging("outsider", f.orgB).listMessagePreview(conversation.id)),
  ).toBeInstanceOf(AccessDeniedError);
});
