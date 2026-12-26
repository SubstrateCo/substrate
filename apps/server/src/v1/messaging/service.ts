import type { messageInput } from "@substrate/contracts/messaging/input";
import type { conversationLinksInput } from "@substrate/contracts/urls/input";

import type { CommittedPublisher } from "../../shared/committed";
import type { WorkspaceScope } from "../../shared/scope/types";
import { ServiceError } from "../../shared/service-result";
import { contentLinks } from "./link-content";
import type { z } from "zod";

export async function listConversationLinks(
  scope: WorkspaceScope,
  input: z.output<typeof conversationLinksInput>,
) {
  const pageSize = 50;
  const items = [];
  let beforeMessageId = input.beforeMessageId;
  for (;;) {
    const page = await scope.repositories.messaging.listLinkSources(input.conversationId, {
      beforeMessageId,
    });
    for (const { body, ...source } of page.items) {
      const links = contentLinks(body);
      if (!links.length) continue;
      if (items.length === pageSize) return { items, nextCursor: items.at(-1)!.messageId };
      items.push({ ...source, links });
    }
    if (!page.nextCursor) return { items, nextCursor: null };
    beforeMessageId = page.nextCursor;
  }
}

export async function sendConversationMessage(
  scope: WorkspaceScope,
  input: z.output<typeof messageInput>,
  publish: CommittedPublisher,
) {
  if (input.expectedUserId && input.expectedUserId !== scope.userId)
    throw new ServiceError("FORBIDDEN", "The signed-in account changed. Reload before sending.");
  const { messaging } = scope.repositories;
  const sent = await publish(
    await messaging.sendMessage(
      input.conversationId,
      input.body,
      input.threadId,
      input.requestId,
      input.attachmentFileIds,
      input.replyToMessageId,
    ),
  );
  return (await messaging.sentMessageRow(sent).catch(() => undefined)) ?? sent;
}
