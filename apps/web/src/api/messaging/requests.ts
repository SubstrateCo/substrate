import { type ApiInput, readResult } from "@substrate/contracts/http-result";
import type { reactionListInput } from "@substrate/contracts/messaging/input";

import { api, get, jsonRequest } from "../client";
import type { z } from "zod";

export type Message = Awaited<ReturnType<typeof listMessages>>[number];
export const recentShareChannels = (signal?: AbortSignal) =>
  readResult(api.messaging["recent-channels"].$get({}, { init: { signal } }));
export const setChannelArchived = jsonRequest(api.messaging.conversations.archive.$post);

export const listConversations = get(api.messaging.conversations.$get);
export const listMessages = get(api.messaging.messages.$get);
export const listMessagePreview = get(api.messaging.messages.preview.$get);
export const listThreadPreview = get(api.messaging.messages["thread-preview"].$get);
export const createConversation = jsonRequest(api.messaging.conversations.$post);
export const sendMessage = jsonRequest(api.messaging.messages.$post);
const getMessageSummary = get(api.messaging.messages.summary.$get);
/** A message's reactions and reply count, as a history page shows them. */
export const loadMessageSummary = (
  organizationId: string,
  conversationId: string,
  messageId: string,
) => getMessageSummary({ data: { organizationId, conversationId, messageId } });
export const toggleReaction = jsonRequest(api.messaging.reactions.$post);
export const listReactions = ({
  data,
  signal,
}: ApiInput<Omit<z.output<typeof reactionListInput>, "limit"> & { limit?: number }>) =>
  readResult(
    api.messaging.reactions.$get(
      { query: { ...data, limit: String(data.limit ?? 3) } },
      { init: { signal } },
    ),
  );
export type Reactor = Awaited<ReturnType<typeof listReactions>>["items"][number];
export const addMembers = jsonRequest(api.messaging.members.$post);
export const addAgent = jsonRequest(api.messaging.agents.add.$post);
export const removeAgent = jsonRequest(api.messaging.agents.remove.$post);
export const listDiscussionAgents = get(api.messaging["discussion-agents"].$get);
export const addDiscussionAgent = jsonRequest(api.messaging["discussion-agents"].add.$post);
export const removeDiscussionAgent = jsonRequest(api.messaging["discussion-agents"].remove.$post);
export const removeMember = jsonRequest(api.messaging.members.remove.$post);
export const editMessage = jsonRequest(api.messaging.messages.edit.$post);
export const deleteMessage = jsonRequest(api.messaging.messages.delete.$post);
export const settleMessage = jsonRequest(api.messaging.messages.settle.$post);
export const moveThread = jsonRequest(api.messaging.messages.move.$post);
export const getProfile = get(api.messaging.profiles.$get);

export const listManagedConversations = get(api.messaging.conversations.managed.$get);
export const listManagedMembers = get(api.messaging.conversations.managed.members.$get);
export const listMembers = get(api.messaging.conversations.members.$get);
export const getDeleteImpact = get(api.messaging.conversations["delete-impact"].$get);
export const joinConversation = jsonRequest(api.messaging.conversations.join.$post);
export const leaveConversation = jsonRequest(api.messaging.conversations.leave.$post);
export const transferOwnership = jsonRequest(api.messaging.conversations.owner.$post);
export const deleteConversation = jsonRequest(api.messaging.conversations.delete.$post);
