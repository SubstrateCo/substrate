import { AccessDeniedError } from "../../../errors";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { messagingMessages } from "../schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("link sources retain message and thread context and reflect edits and deletion", async () => {
  await f.verifyEmails();
  const service = f.messaging("alice");
  const conversation = await service.createConversation({ kind: "channel", name: "Links" });
  const root = await service.sendMessage(
    conversation.id,
    "https://github.com/acme/work/issues/1 https://github.com/acme/work/issues/1",
  );
  const reply = await service.sendMessage(
    conversation.id,
    "[Design](https://www.figma.com/design/abc/Test)",
    root.id,
  );
  const page = await service.listLinkSources(conversation.id);
  expect(page.items.map((item) => item.messageId)).toEqual([reply.id, root.id]);
  expect(page.items[0]).toMatchObject({
    threadId: root.id,
    authorName: "Alice",
    body: "[Design](https://www.figma.com/design/abc/Test)",
  });
  await service.editMessage(root.id, "https://example.com/new");
  expect((await service.listLinkSources(conversation.id)).items[1]!.body).toBe(
    "https://example.com/new",
  );
  await service.deleteMessage(reply.id);
  expect(
    (await service.listLinkSources(conversation.id)).items.map((item) => item.messageId),
  ).toEqual([root.id]);
});

test("one source page skips plain messages that cannot hold a link", async () => {
  await f.verifyEmails();
  const service = f.messaging("alice");
  const conversation = await service.createConversation({ kind: "channel", name: "Busy" });
  const message = (body: string, index: number) => ({
    conversationId: conversation.id,
    authorActorEntityId: f.alice,
    authorOrganizationId: f.orgA,
    body,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)),
  });
  // Every way a body can hold a recognized link, including encoded and unusual hosts.
  const linked = [
    "https://example.org/plan",
    "See example.org/help",
    "[Doc](HTTP://intranet/doc)",
    "<http://localhost:3000>",
    "localhost:3000 is up",
    "[x](https&#58;//example&#46;com)",
    "Ping 192.168.0.1 now",
    "[ref]\n\n[ref]: https://example.edu/reference",
    "Open example。com",
  ];
  const plain = ["Done. Next", "Sounds good!", "Ship it.", "Why? Because", "Okay.\n\nThanks"];
  await f.db
    .insert(messagingMessages)
    .values([
      ...linked.map((body, index) => message(body, index)),
      ...Array.from({ length: 1000 }, (_, index) =>
        message(plain[index % plain.length]!, linked.length + index),
      ),
    ]);
  const page = await service.listLinkSources(conversation.id);
  expect(page.items.map((item) => item.body).toSorted()).toEqual(linked.toSorted());
  expect(page.nextCursor).toBeNull();
});

test("private conversation links and foreign cursors do not leak", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const privateChannel = await alice.createConversation({
    kind: "channel",
    name: "Private links",
    private: true,
  });
  const message = await alice.sendMessage(privateChannel.id, "https://example.org/private");
  expect(await rejection(f.messaging("bob").listLinkSources(privateChannel.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  const publicChannel = await alice.createConversation({ kind: "channel", name: "Public links" });
  expect(
    await rejection(alice.listLinkSources(publicChannel.id, { beforeMessageId: message.id })),
  ).toBeInstanceOf(AccessDeniedError);
});

test("source pages paginate equal timestamps without gaps and reread current content", async () => {
  await f.verifyEmails();
  const service = f.messaging("alice");
  const conversation = await service.createConversation({ kind: "channel", name: "History" });
  const rows = await f.db
    .insert(messagingMessages)
    .values(
      Array.from({ length: 105 }, (_, index) => ({
        conversationId: conversation.id,
        authorActorEntityId: f.alice,
        authorOrganizationId: f.orgA,
        body: `https://example.org/${index}`,
        createdAt: new Date("2026-12-01T00:00:00Z"),
      })),
    )
    .returning();
  const first = await service.listLinkSources(conversation.id);
  expect(first.items).toHaveLength(100);
  expect(first.nextCursor).not.toBeNull();
  const second = await service.listLinkSources(conversation.id, {
    beforeMessageId: first.nextCursor!,
  });
  expect(second.items).toHaveLength(5);
  expect(second.nextCursor).toBeNull();
  expect(new Set([...first.items, ...second.items].map((item) => item.messageId))).toEqual(
    new Set(rows.map((row) => row.id)),
  );
  await f.db
    .update(messagingMessages)
    .set({ body: "See notes.txt" })
    .where(eq(messagingMessages.conversationId, conversation.id));
  const changed = await service.listLinkSources(conversation.id);
  expect(changed.items.every((item) => item.body === "See notes.txt")).toBe(true);
  expect(changed.nextCursor).not.toBeNull();
});
