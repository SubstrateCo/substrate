import { entityGrants } from "../../../core/permissions/schema";
import { createStorageRepository } from "../../../core/storage/repository";
import { storedFiles } from "../../../core/storage/schema";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { mcpFixture } from "../../../testing/agent-work/mcp";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { createAcceptedMessagingService } from "../../../testing/messaging";
import { rejection } from "../../../testing/rejection";
import { agentRequests } from "../../agent-work/requests/requests.schema";
import { attachmentReferences } from "../../files/repository";
import { messageAttachments } from "../../files/schema";
import { createMessagingService } from "../../messaging/service";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

async function upload(filename: string, userId = "alice", organizationId = f.orgA) {
  const [row] = await f.db
    .insert(storedFiles)
    .values({
      id: crypto.randomUUID(),
      organizationId,
      uploadedBy: userId,
      purpose: "file",
      filename,
      contentType: "video/mp4",
      size: 6,
      objectKey: crypto.randomUUID(),
      sha256: "a".repeat(64),
    })
    .returning();
  return row!;
}

async function fixture() {
  const x = await mcpFixture(f);
  const channel = await x.alice.createConversation({
    kind: "channel",
    name: "Video cuts",
    private: true,
  });
  await x.alice.addMembers(channel.id, ["bob@example.com"]);
  const files = await Promise.all(
    ["draft.mp4", "draft.mp4", "final.mp4"].map((name) => upload(name)),
  );
  const root = await x.alice.sendMessage(
    channel.id,
    "Keep the Bright Groove final.",
    undefined,
    undefined,
    files.map((file) => file.id),
  );
  const reply = await x.alice.sendMessage(channel.id, "Final approved.", root.id);
  const attachments = root.attachments.slice(0, 2).map((item) => ({
    messageId: root.id,
    attachmentId: item.id,
    filename: item.filename,
  }));
  const turn = dmTurn(x.dm.id);
  const work = await ownerAgentWork(f.db, x.owner);
  const input = { requestId: crypto.randomUUID(), attachments };
  return { ...x, channel, files, root, reply, turn, work, input };
}

test("approved cleanup keeps the final, body, replies and shared references, with a durable receipt and read-back", async () => {
  const x = await fixture();
  const saved = await x.call(
    "save_file",
    {
      requestId: crypto.randomUUID(),
      file: {
        type: "message_attachment",
        messageId: x.root.id,
        attachmentId: x.root.attachments[0]!.id,
      },
    },
    x.turn,
  );
  const shared = await x.call(
    "reply",
    {
      requestId: crypto.randomUUID(),
      topLevel: true,
      body: "Still needed here",
      attachments: [
        {
          type: "message_attachment",
          messageId: x.root.id,
          attachmentId: x.root.attachments[0]!.id,
        },
      ],
    },
    x.turn,
  );
  const proposalId = await x.pending("remove_message_attachments", x.input, x.turn);
  expect(await x.pending("remove_message_attachments", x.input, x.turn)).toBe(proposalId);
  expect(
    await rejection(
      x.pending(
        "remove_message_attachments",
        {
          ...x.input,
          attachments: [x.input.attachments[0]!],
        },
        x.turn,
      ),
    ),
  ).toBeInstanceOf(ConflictError);
  expect(
    (await x.call("read_thread", { messageId: x.root.id }, x.turn)).root.attachments,
  ).toHaveLength(3);
  const outcome = (await x.work.approveProposal(proposalId)).result.outcome;
  expect(outcome).toMatchObject({
    status: "executed",
    result: {
      results: x.input.attachments.map((item) => ({ ...item, status: "removed" })),
      messages: [{ messageId: x.root.id, attachments: [{ filename: "final.mp4" }] }],
    },
  });
  const thread = await x.call("read_thread", { messageId: x.root.id }, x.turn);
  expect(thread.root.body).toBe(x.root.body);
  expect(thread.root.attachments.map((item) => item.file)).toEqual([
    {
      type: "message_attachment",
      messageId: x.root.id,
      attachmentId: x.root.attachments[2]!.id,
    },
  ]);
  expect(
    await rejection(
      x.call(
        "read_file",
        {
          file: {
            type: "message_attachment",
            messageId: x.root.id,
            attachmentId: x.root.attachments[0]!.id,
          },
        },
        x.turn,
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(thread.replies.items.map((item) => ({ id: item.id, body: item.body }))).toEqual([
    { id: x.reply.id, body: x.reply.body },
  ]);
  expect((await x.call("get_record", { recordId: saved.entityId }, x.turn)).recordId).toBe(
    saved.entityId,
  );
  expect(
    (await x.call("read_thread", { messageId: shared.messageId }, x.turn)).root.attachments,
  ).toHaveLength(1);
  expect(await x.pending("remove_message_attachments", x.input, x.turn)).toBe(proposalId);
  expect(await rejection(x.work.approveProposal(proposalId))).toBeInstanceOf(ConflictError);
  const [audit] = await f.db.select().from(agentRequests).where(eq(agentRequests.id, proposalId));
  expect(audit).toMatchObject({
    status: "executed",
    proposedAction: {
      tool: "remove_message_attachments",
      input: { attachments: x.input.attachments },
    },
    outcome,
  });
  const storage = createStorageRepository(f.db, attachmentReferences);
  await storage.pruneUnusedFiles(new Date(Date.now() + 1000));
  expect((await f.db.select().from(storedFiles)).map((row) => row.id).sort()).toEqual(
    [x.files[0]!.id, x.files[2]!.id].sort(),
  );
});

test("declined approval removes nothing and a requestId retry does not create another proposal", async () => {
  const x = await fixture();
  const proposalId = await x.pending("remove_message_attachments", x.input, x.turn);
  await x.work.declineProposal(proposalId);
  expect(await x.pending("remove_message_attachments", x.input, x.turn)).toBe(proposalId);
  expect(
    (await x.call("read_thread", { messageId: x.root.id }, x.turn)).root.attachments,
  ).toHaveLength(3);
  expect(await rejection(x.work.approveProposal(proposalId))).toBeInstanceOf(ConflictError);
});

test("read access does not allow removal from another person's message, even in a mixed batch", async () => {
  const x = await fixture();
  const file = await upload("someone-elses.mp4", "bob");
  const message = await x.bob.sendMessage(x.channel.id, "Do not remove", undefined, undefined, [
    file.id,
  ]);
  expect(
    (await x.call("read_thread", { messageId: message.id }, x.turn)).root.attachments,
  ).toHaveLength(1);
  expect(
    await rejection(
      x.pending(
        "remove_message_attachments",
        {
          requestId: crypto.randomUUID(),
          attachments: [
            ...x.input.attachments,
            {
              messageId: message.id,
              attachmentId: message.attachments[0]!.id,
              filename: file.filename,
            },
          ],
        },
        x.turn,
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    (await x.call("read_thread", { messageId: x.root.id }, x.turn)).root.attachments,
  ).toHaveLength(3);
});

test("foreign and private messages cannot be targeted, and access is checked again at approval", async () => {
  const x = await fixture();
  const outsider = createMessagingService(f.db, { userId: "outsider", organizationId: f.orgB });
  const foreignChannel = await outsider.createConversation({ kind: "channel", name: "Other org" });
  const foreign = await outsider.sendMessage(foreignChannel.id, "Foreign");
  const privateChannel = await x.bob.createConversation({
    kind: "channel",
    name: "Private",
    private: true,
  });
  const hidden = await x.bob.sendMessage(privateChannel.id, "Hidden");
  for (const message of [foreign, hidden]) {
    expect(
      await rejection(
        x.pending(
          "remove_message_attachments",
          {
            requestId: crypto.randomUUID(),
            attachments: [
              { messageId: message.id, attachmentId: crypto.randomUUID(), filename: "secret.mp4" },
            ],
          },
          x.turn,
        ),
      ),
    ).toBeInstanceOf(AccessDeniedError);
  }
  const proposalId = await x.pending("remove_message_attachments", x.input, x.turn);
  await x.alice.leaveConversation(x.channel.id, "bob");
  expect((await x.work.approveProposal(proposalId)).result.outcome.status).toBe("failed");
  expect(
    await f.db.select().from(messageAttachments).where(eq(messageAttachments.messageId, x.root.id)),
  ).toHaveLength(3);
});

test("missing attachments have explicit per-target results without blocking the selected drafts", async () => {
  const x = await fixture();
  const absent = {
    messageId: x.root.id,
    attachmentId: crypto.randomUUID(),
    filename: "already-gone.mp4",
  };
  const input = { requestId: crypto.randomUUID(), attachments: [x.input.attachments[0]!, absent] };
  const proposalId = await x.pending("remove_message_attachments", input, x.turn);
  expect((await x.work.approveProposal(proposalId)).result.outcome).toMatchObject({
    status: "executed",
    result: {
      results: [
        { ...input.attachments[0], status: "removed" },
        { ...absent, status: "missing_or_removed" },
      ],
    },
  });
  const again = await x.pending(
    "remove_message_attachments",
    { ...input, requestId: crypto.randomUUID() },
    x.turn,
  );
  expect((await x.work.approveProposal(again)).result.outcome).toMatchObject({
    status: "executed",
    result: {
      results: input.attachments.map((item) => ({ ...item, status: "missing_or_removed" })),
    },
  });
});

test("approval labels must match the selected attachment, and a moved target fails without partial deletion", async () => {
  const x = await fixture();
  expect(
    await rejection(
      x.pending(
        "remove_message_attachments",
        {
          ...x.input,
          attachments: [{ ...x.input.attachments[0], filename: "misleading-name.mp4" }],
        },
        x.turn,
      ),
    ),
  ).toBeInstanceOf(ValidationError);
  const proposalId = await x.pending("remove_message_attachments", x.input, x.turn);
  const other = await x.alice.createConversation({ kind: "channel", name: "Moved" });
  await x.alice.moveThread(x.root.id, other.id);
  expect((await x.work.approveProposal(proposalId)).result.outcome.status).toBe("failed");
  expect(
    await f.db.select().from(messageAttachments).where(eq(messageAttachments.messageId, x.root.id)),
  ).toHaveLength(3);
});

test("the owner can approve detaching an agent-authored attachment without deleting its message", async () => {
  const x = await fixture();
  const sent = await x.call(
    "reply",
    {
      requestId: crypto.randomUUID(),
      body: "Generated draft",
      topLevel: true,
      attachments: [
        {
          type: "message_attachment",
          messageId: x.root.id,
          attachmentId: x.root.attachments[0]!.id,
        },
      ],
    },
    x.turn,
  );
  const file = sent.attachments[0]!;
  if (file.file.type !== "message_attachment") throw new Error("Expected a message attachment");
  const proposalId = await x.pending(
    "remove_message_attachments",
    {
      requestId: crypto.randomUUID(),
      attachments: [
        {
          messageId: sent.messageId,
          attachmentId: file.file.attachmentId,
          filename: file.filename,
        },
      ],
    },
    x.turn,
  );
  expect((await x.work.approveProposal(proposalId)).result.outcome.status).toBe("executed");
  expect((await x.call("read_thread", { messageId: sent.messageId }, x.turn)).root).toMatchObject({
    body: "Generated draft",
    attachments: [],
  });
});

test("a readable record discussion still needs comment access at proposal and approval", async () => {
  const x = await fixture();
  const bob = f.forActor(f.bob);
  const project = await bob.projects.create({ name: "Restricted project" });
  const task = await bob.tasks.create({ projectEntityId: project.entityId, title: "Video review" });
  await bob.projects.share(project.entityId, f.alice, "comment");
  const conversationId = await bob.tasks.ensureDiscussion(task.entityId);
  const file = await upload("discussion-draft.mp4");
  const message = await x.alice.sendMessage(conversationId, "My draft", undefined, undefined, [
    file.id,
  ]);
  const input = {
    requestId: crypto.randomUUID(),
    attachments: [
      { messageId: message.id, attachmentId: message.attachments[0]!.id, filename: file.filename },
    ],
  };
  const proposalId = await x.pending("remove_message_attachments", input, x.turn);
  await f.db
    .update(entityGrants)
    .set({ level: "view" })
    .where(eq(entityGrants.entityId, project.entityId));
  expect(
    (await x.call("read_thread", { messageId: message.id }, x.turn)).root.attachments,
  ).toHaveLength(1);
  expect((await x.work.approveProposal(proposalId)).result.outcome.status).toBe("failed");
  expect(
    await rejection(
      x.pending("remove_message_attachments", { ...input, requestId: crypto.randomUUID() }, x.turn),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await f.db
      .select()
      .from(messageAttachments)
      .where(eq(messageAttachments.messageId, message.id)),
  ).toHaveLength(1);
});

test("an owner's readable attachment in a partner organization's channel cannot be removed", async () => {
  const x = await fixture();
  const partner = createAcceptedMessagingService(f.db, {
    userId: "outsider",
    organizationId: f.orgB,
  });
  const channel = await partner.createConversation({
    kind: "channel",
    name: "Partner-owned",
    private: true,
    emails: ["alice@example.com"],
  });
  const file = await upload("shared-draft.mp4");
  const sent = await x.alice.sendMessage(channel.id, "Owner's shared draft", undefined, undefined, [
    file.id,
  ]);
  expect(
    (await x.call("read_thread", { messageId: sent.id }, x.turn)).root.attachments,
  ).toHaveLength(1);
  expect(
    await rejection(
      x.pending(
        "remove_message_attachments",
        {
          requestId: crypto.randomUUID(),
          attachments: [
            { messageId: sent.id, attachmentId: sent.attachments[0]!.id, filename: file.filename },
          ],
        },
        x.turn,
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await f.db.select().from(messageAttachments).where(eq(messageAttachments.messageId, sent.id)),
  ).toHaveLength(1);
});
