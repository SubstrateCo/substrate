import { realtimeKeys } from "@substrate/contracts/realtime";

import type { RepositoryContext } from "../../../../core/repository-context";
import type { SessionIdentity } from "../../../../core/session/identity";
import { messagingSession } from "../../../../core/session/messaging";
import { AccessDeniedError, ValidationError } from "../../../../errors";
import { hintFileRecords } from "../../../files/library/hints";
import { messageAttachmentMetadata } from "../../../files/metadata";
import { messageAttachments } from "../../../files/schema";
import { requireMutableMeetingMessages } from "../../../meetings/messages";
import { requireMessage } from "../../access";
import { hintDiscussionChange, requireDiscussionPost } from "../../discussions";
import { messagingMessages } from "../../schema";
import { ownsAgentAuthor } from "./message-mutations";
import { and, eq, isNull } from "drizzle-orm";

interface AttachmentSelection {
  messageId: string;
  attachmentId: string;
  filename: string;
}
type Selection = AttachmentSelection[];
interface RemovalResult extends AttachmentSelection {
  status: "removed" | "missing_or_removed";
}

/** Approval delegates the person's existing message authority, never just read access. */
export async function checkAttachmentRemoval(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  attachments: Selection,
) {
  const owner = await messagingSession(ctx.db, {
    userId: identity.userId,
    organizationId: identity.organizationId,
  });
  const messages = [];
  for (const messageId of new Set(attachments.map((item) => item.messageId))) {
    const { message, conversation } = await requireMessage(ctx.db, identity, messageId);
    const inOrganization =
      conversation.organizationId === identity.organizationId &&
      message.authorOrganizationId === identity.organizationId;
    if (
      message.deletedAt ||
      !inOrganization ||
      (message.authorActorEntityId !== owner.actor.entityId &&
        !(await ownsAgentAuthor(ctx.db, identity, message.authorActorEntityId)))
    )
      throw new AccessDeniedError();
    await requireDiscussionPost(owner.context, conversation);
    messages.push({ message, conversation });
  }
  await requireMutableMeetingMessages(
    ctx.db,
    messages.map(({ message }) => message.id),
  );
  const metadata = await messageAttachmentMetadata(
    ctx.db,
    messages.map(({ message }) => message.id),
  );
  for (const item of attachments) {
    const found = metadata.find(
      (row) => row.messageId === item.messageId && row.id === item.attachmentId,
    );
    if (found && found.filename !== item.filename)
      throw new ValidationError(
        "The attachment filename changed. Read the message again and copy its exact locator and filename.",
      );
  }
  return { messages, metadata };
}

/** The caller runs this inside the approved proposal's transaction. */
export async function removeMessageAttachments(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  attachments: Selection,
): Promise<{ results: RemovalResult[] }> {
  const { messages, metadata } = await checkAttachmentRemoval(ctx, identity, attachments);
  // Bind the current message placement and author before changing any attachment references.
  for (const { message } of messages) {
    if (
      !attachments.some(
        (item) =>
          item.messageId === message.id &&
          metadata.some((row) => row.messageId === message.id && row.id === item.attachmentId),
      )
    )
      continue;
    const bound = await ctx.db
      .update(messagingMessages)
      .set({ editedAt: new Date() })
      .where(
        and(
          eq(messagingMessages.id, message.id),
          eq(messagingMessages.conversationId, message.conversationId),
          eq(messagingMessages.authorActorEntityId, message.authorActorEntityId),
          isNull(messagingMessages.deletedAt),
        ),
      )
      .returning({ id: messagingMessages.id });
    if (!bound.length) throw new AccessDeniedError();
  }
  const results: RemovalResult[] = [];
  const fileIds: string[] = [];
  for (const item of attachments) {
    const { message } = messages.find(({ message }) => message.id === item.messageId)!;
    const removed = await ctx.db
      .delete(messageAttachments)
      .where(
        and(
          eq(messageAttachments.fileOrganizationId, identity.organizationId),
          eq(messageAttachments.conversationId, message.conversationId),
          eq(messageAttachments.messageId, item.messageId),
          eq(messageAttachments.id, item.attachmentId),
        ),
      )
      .returning({ fileId: messageAttachments.fileId });
    fileIds.push(...removed.map((row) => row.fileId));
    results.push({ ...item, status: removed.length ? "removed" : "missing_or_removed" });
  }
  await hintFileRecords(ctx, fileIds);
  for (const { message, conversation } of messages) {
    if (!results.some((item) => item.messageId === message.id && item.status === "removed"))
      continue;
    ctx.effects.hint({
      audience: realtimeKeys.conversation(conversation.id),
      domain: "messaging",
      scope: "edits",
      messageId: message.id,
      threadId: message.threadId,
    });
    await hintDiscussionChange(ctx, conversation);
  }
  return { results };
}
