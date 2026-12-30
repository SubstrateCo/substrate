import type { messageInput } from "@substrate/contracts/messaging/input";
import type { conversationLinksInput } from "@substrate/contracts/urls/input";

import type { CommittedPublisher } from "../../shared/committed";
import { collectPages, paginate } from "../../shared/pagination";
import type { WorkspaceScope } from "../../shared/scope/types";
import { ServiceError } from "../../shared/service-result";
import { contentLinks } from "./link-content";
import { Option, Stream } from "effect";
import type { z } from "zod";

export async function listConversationLinks(
  scope: WorkspaceScope,
  input: z.output<typeof conversationLinksInput>,
) {
  const pageSize = 50;
  const matches = await paginate(async (beforeMessageId) => {
    const page = await scope.repositories.messaging.listLinkSources(input.conversationId, {
      beforeMessageId,
    });
    return [page.items, page.nextCursor ? Option.some(page.nextCursor) : Option.none()] as const;
  }, input.beforeMessageId).pipe(
    // Stop parsing Markdown as soon as we find one more matching message.
    Stream.rechunk(1),
    Stream.map(({ body, ...source }) => ({ ...source, links: contentLinks(body) })),
    Stream.filter(({ links }) => links.length > 0),
    Stream.take(pageSize + 1),
    collectPages,
  );
  const items = matches.slice(0, pageSize);
  return { items, nextCursor: matches.length > pageSize ? items.at(-1)!.messageId : null };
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
