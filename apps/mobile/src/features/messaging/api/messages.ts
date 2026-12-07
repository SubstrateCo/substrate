import { readResult } from "@substrate/contracts/http-result";

import { api } from "@/api/client";

const messaging = api.messaging;
const init = (signal?: AbortSignal) => ({ init: { signal } });

export type MessagePageQuery = {
  organizationId: string;
  conversationId: string;
  threadId?: string;
  beforeMessageId?: string;
  aroundMessageId?: string;
  afterMessageId?: string;
};

export const listMessages = (query: MessagePageQuery, signal?: AbortSignal) =>
  readResult(messaging.messages.$get({ query }, init(signal)));
export const sendMessage = (json: {
  organizationId: string;
  conversationId: string;
  threadId?: string;
  body: string;
  attachmentFileIds?: string[];
  requestId: string;
}) => readResult(messaging.messages.$post({ json }));
export const editMessage = (json: { organizationId: string; messageId: string; body: string }) =>
  readResult(messaging.messages.edit.$post({ json }));
export const deleteMessage = (json: { organizationId: string; messageId: string }) =>
  readResult(messaging.messages.delete.$post({ json }));
/** Settles an open thread, or reopens a settled one. */
export const settleMessage = (json: {
  organizationId: string;
  messageId: string;
  settled: boolean;
}) => readResult(messaging.messages.settle.$post({ json }));
/** Moves a top-level message and all its replies to another channel. */
export const moveThread = (json: {
  organizationId: string;
  messageId: string;
  conversationId: string;
}) => readResult(messaging.messages.move.$post({ json }));
/** Where a message is now, after its thread moved to another channel. */
export const getMessageLocation = (
  query: { organizationId: string; messageId: string },
  signal?: AbortSignal,
) => readResult(api.context["message-location"].$get({ query }, init(signal)));
/** The links shared in a conversation. */
export const listConversationLinks = (
  query: { organizationId: string; conversationId: string },
  signal?: AbortSignal,
) => readResult(messaging.links.$get({ query }, init(signal)));
export const toggleReaction = (json: {
  organizationId: string;
  messageId: string;
  emoji: string;
}) => readResult(messaging.reactions.$post({ json }));
export const listReactions = (
  query: {
    organizationId: string;
    messageId: string;
    emoji?: string;
    afterActorId?: string;
    limit: number;
  },
  signal?: AbortSignal,
) =>
  readResult(
    messaging.reactions.$get({ query: { ...query, limit: String(query.limit) } }, init(signal)),
  );
