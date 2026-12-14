import { sessionKeys } from "@substrate/contracts/agent-work";

import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import {
  agentWorkItems,
  entities,
  meetingCalls,
  messagingChannels,
  messagingConversations,
  messagingMessages,
} from "../../schema";
import { hostFixture } from "../../testing/agent-work/host";
import { threadTurn } from "../../testing/agent-work/turns";
import { setupDatabase } from "../../testing/database/database";
import { backendOf, untilBlockedBy } from "../../testing/locks";
import { rejection } from "../../testing/rejection";
import { createMeetingRepository } from "../meetings/repository";
import { resourceRepository } from "../resources/repository";
import { createMessagingService } from "./service";
import { beforeEach, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
beforeEach(async () => {
  await f.verifyEmails();
});
const chat = (userId = "alice") => createMessagingService(f.db, { userId, organizationId: f.orgA });

test("channel identities reject another organization and a non-channel entity", async () => {
  const project = await f.forActor(f.alice).projects.create({ name: "Not a channel" });
  expect(
    await rejection(
      f.db.insert(messagingChannels).values({
        organizationId: f.orgA,
        entityId: project.entityId,
      }),
    ),
  ).toMatchObject({ cause: { code: "23503" } });
  const channel = await chat().createConversation({ kind: "channel", name: "Scoped" });
  expect(
    await rejection(
      f.db
        .update(messagingConversations)
        .set({ organizationId: f.orgB })
        .where(eq(messagingConversations.id, channel.id)),
    ),
  ).toMatchObject({ cause: { code: "23503" } });
});

test.each(["message", "call"] as const)(
  "a new %s cannot commit after a concurrent archive wins",
  async (activity) => {
    const channel = await chat().createConversation({ kind: "channel", name: "Closing" });
    const held = Promise.withResolvers<number>();
    const release = Promise.withResolvers<void>();
    const archiving = f.db.transaction(async (tx) => {
      await createMessagingService(tx, {
        userId: "alice",
        organizationId: f.orgA,
      }).setChannelArchived(channel.id, true);
      held.resolve(await backendOf(tx));
      await release.promise;
    });
    let posting: Promise<unknown> | undefined;
    try {
      const holder = await held.promise;
      posting = rejection(
        activity === "message"
          ? chat("bob").sendMessage(channel.id, "Too late")
          : createMeetingRepository(f.db, { userId: "alice", organizationId: f.orgA }).join(
              channel.id,
            ),
      );
      await untilBlockedBy(holder, posting);
    } finally {
      release.resolve();
      await archiving;
    }
    expect(await posting).toBeInstanceOf(ConflictError);
    expect(await f.db.select().from(messagingMessages)).toEqual([]);
    expect(await f.db.select().from(meetingCalls)).toEqual([]);
  },
);

test("archived channels leave the default list but retain history and direct access", async () => {
  const owner = chat();
  const channel = await owner.createConversation({ kind: "channel", name: "Launch" });
  const message = await owner.sendMessage(channel.id, "Keep this");
  await owner.setChannelArchived(channel.id, true);
  expect((await owner.listConversations()).some((row) => row.id === channel.id)).toBe(false);
  const [archived] = await owner.listConversations(channel.id);
  expect(archived?.archived).toBe(true);
  expect(archived?.canPost).toBe(false);
  expect((await owner.listMessages(channel.id)).map((row) => row.id)).toContain(message.id);
  expect(await rejection(owner.sendMessage(channel.id, "Too late"))).toBeInstanceOf(
    ValidationError,
  );
  expect(await rejection(owner.editMessage(message.id, "Changed"))).toBeInstanceOf(ValidationError);
  expect(await rejection(owner.toggleReaction(message.id, "👍"))).toBeInstanceOf(ValidationError);
  expect((await owner.listConversations(undefined, "archived")).map((row) => row.id)).toEqual([
    channel.id,
  ]);
  await owner.setChannelArchived(channel.id, false);
  expect((await owner.listConversations()).some((row) => row.id === channel.id)).toBe(true);
  await owner.sendMessage(channel.id, "Restored");
});

test("archiving holds queued turns until restore without stopping an existing turn's final reply", async () => {
  const x = await hostFixture(f);
  const channel = await x.alice.createConversation({ kind: "channel", name: "Research" });
  const root = await x.alice.sendMessage(channel.id, "Finish the report");
  const running = threadTurn(channel.id, root.id);
  await x.turn(running);
  const routineId = crypto.randomUUID();
  const queued = await x.session({
    key: sessionKeys.routine(routineId),
    kind: "routine",
    destination: { conversationId: channel.id, threadId: null },
  });
  const item = await x.item(queued, {
    source: "routine",
    routineId,
    revision: 1,
    scheduledAt: new Date().toISOString(),
  });
  await x.alice.setChannelArchived(channel.id, true);
  expect(await x.claim()).toEqual([]);
  expect((await x.itemRow(item.id)).status).toBe("pending");
  const before = await f.db.select({ id: agentWorkItems.id }).from(agentWorkItems);
  const reply = await x.call(
    "reply",
    { requestId: crypto.randomUUID(), body: "Report complete." },
    running,
  );
  expect(
    (await x.alice.listMessages(channel.id, root.id)).find((row) => row.id === reply.messageId)
      ?.body,
  ).toBe("Report complete.");
  expect(await f.db.select({ id: agentWorkItems.id }).from(agentWorkItems)).toEqual(before);
  await x.alice.setChannelArchived(channel.id, false);
  expect((await x.claim()).map((turn) => turn.session.id)).toContain(queued.id);
});

test("resource deletion removes a channel's entity and conversation together", async () => {
  const channel = await chat().createConversation({ kind: "channel", name: "Obsolete" });
  const admin = resourceRepository(
    new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice }),
  );
  await admin.manage({
    organizationId: f.orgA,
    entityId: channel.id,
    type: "channel",
    action: "delete",
  });
  expect(await f.db.select().from(entities).where(eq(entities.entityId, channel.id))).toEqual([]);
  expect(
    await f.db
      .select()
      .from(messagingConversations)
      .where(eq(messagingConversations.id, channel.id)),
  ).toEqual([]);
});

test("admin channel cleanup never joins the admin or grants private history", async () => {
  const owner = chat("bob");
  const channel = await owner.createConversation({
    kind: "channel",
    name: "Private",
    private: true,
  });
  const admin = resourceRepository(
    new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice }),
  );
  await admin.manage({
    organizationId: f.orgA,
    entityId: channel.id,
    type: "channel",
    action: "archive",
  });
  expect(await chat().listConversations(channel.id)).toEqual([]);
  expect(await rejection(chat().joinConversation(channel.id))).toBeInstanceOf(AccessDeniedError);
  expect((await owner.listConversations(channel.id))[0]?.archived).toBe(true);
});
