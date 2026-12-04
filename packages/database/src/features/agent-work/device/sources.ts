import type { AgentSourcesResult } from "@substrate/contracts/agent-work";

import { actorAuthorKind } from "../../../core/actors/display-name";
import { joinActorAccount, joinedActorName } from "../../../core/actors/joined-profile";
import { actors } from "../../../core/actors/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { type ResolvedDeviceIdentity } from "../../../core/session/device";
import { messageAttachmentMetadata } from "../../files/metadata";
import { visibleConversations } from "../../messaging/access";
import { conversationDisplayName } from "../../messaging/display-name";
import { messagingConversations, messagingMessages } from "../../messaging/schema";
import { and, eq, inArray, isNull } from "drizzle-orm";

export async function loadSourcesForDevice(
  tx: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  messageIds: string[],
): Promise<AgentSourcesResult> {
  const ids = [...new Set(messageIds)];
  const rows = ids.length
    ? await joinActorAccount(
        tx
          .select({
            id: messagingMessages.id,
            conversationId: messagingMessages.conversationId,
            threadId: messagingMessages.threadId,
            conversationName: conversationDisplayName(tx, identity),
            conversationKind: messagingConversations.kind,
            actorId: actors.entityId,
            name: joinedActorName(),
            kind: actorAuthorKind(identity.userId),
            body: messagingMessages.body,
            createdAt: messagingMessages.createdAt,
          })
          .from(messagingMessages)
          .innerJoin(
            messagingConversations,
            eq(messagingConversations.id, messagingMessages.conversationId),
          )
          .innerJoin(actors, eq(actors.entityId, messagingMessages.authorActorEntityId))
          .$dynamic(),
      ).where(
        and(
          inArray(messagingMessages.id, ids),
          isNull(messagingMessages.deletedAt),
          visibleConversations(tx, identity),
        ),
      )
    : [];
  const found = new Set(rows.map((row) => row.id));
  const attachments = await messageAttachmentMetadata(tx, [...found]);
  return {
    messages: rows
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
      .map(({ actorId, name, kind, createdAt, ...row }) => ({
        ...row,
        author: { actorId, name, kind },
        createdAt: createdAt.toISOString(),
        attachments: attachments
          .filter((file) => file.messageId === row.id)
          .map((file) => ({
            file: { type: "message_attachment" as const, messageId: row.id, attachmentId: file.id },
            filename: file.filename,
            contentType: file.contentType,
            size: file.size,
          })),
      })),
    inaccessible: ids.filter((id) => !found.has(id)),
  };
}
