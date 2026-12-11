import { type ApiInput, readResult } from "@substrate/contracts/http-result";
import type {
  addAgentInput,
  archiveChannelInput,
  addDiscussionAgentInput,
  conversationInput,
  discussionAgentsInput,
  removeDiscussionAgentInput,
  conversationListInput,
  conversationTargetInput,
  leaveInput,
  ownerInput,
  membersInput,
  messageInput,
  messageListInput,
  profileInput,
  reactionInput,
  reactionListInput,
  removeAgentInput,
  removeMemberInput,
  messageTargetInput,
  messageSummaryInput,
  editMessageInput,
  settleMessageInput,
  moveThreadInput,
} from "@substrate/contracts/messaging/input";
import type { workspaceInput } from "@substrate/contracts/workspace";

import { api } from "../client";
import type { z } from "zod";

export type Message = Awaited<ReturnType<typeof listMessages>>[number];
export const recentShareChannels = (signal?: AbortSignal) =>
  readResult(api.messaging["recent-channels"].$get({}, { init: { signal } }));
export const setChannelArchived = ({
  data,
  signal,
}: ApiInput<z.input<typeof archiveChannelInput>>) =>
  readResult(api.messaging.conversations.archive.$post({ json: data }, { init: { signal } }));

export const listConversations = ({
  data,
  signal,
}: ApiInput<z.input<typeof conversationListInput>>) =>
  readResult(api.messaging.conversations.$get({ query: data }, { init: { signal } }));
export const listMessages = ({ data, signal }: ApiInput<z.input<typeof messageListInput>>) =>
  readResult(api.messaging.messages.$get({ query: data }, { init: { signal } }));
export const listMessagePreview = ({
  data,
  signal,
}: ApiInput<z.input<typeof conversationTargetInput>>) =>
  readResult(api.messaging.messages.preview.$get({ query: data }, { init: { signal } }));
export const createConversation = ({ data, signal }: ApiInput<z.input<typeof conversationInput>>) =>
  readResult(api.messaging.conversations.$post({ json: data }, { init: { signal } }));
export const sendMessage = ({ data, signal }: ApiInput<z.input<typeof messageInput>>) =>
  readResult(api.messaging.messages.$post({ json: data }, { init: { signal } }));
const getMessageSummary = ({ data, signal }: ApiInput<z.input<typeof messageSummaryInput>>) =>
  readResult(api.messaging.messages.summary.$get({ query: data }, { init: { signal } }));
/** A message's reactions and reply count, as a history page shows them. */
export const loadMessageSummary = (
  organizationId: string,
  conversationId: string,
  messageId: string,
) => getMessageSummary({ data: { organizationId, conversationId, messageId } });
export const toggleReaction = ({ data, signal }: ApiInput<z.input<typeof reactionInput>>) =>
  readResult(api.messaging.reactions.$post({ json: data }, { init: { signal } }));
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
export const addMembers = ({ data, signal }: ApiInput<z.input<typeof membersInput>>) =>
  readResult(api.messaging.members.$post({ json: data }, { init: { signal } }));
export const addAgent = ({ data, signal }: ApiInput<z.input<typeof addAgentInput>>) =>
  readResult(api.messaging.agents.add.$post({ json: data }, { init: { signal } }));
export const removeAgent = ({ data, signal }: ApiInput<z.input<typeof removeAgentInput>>) =>
  readResult(api.messaging.agents.remove.$post({ json: data }, { init: { signal } }));
export const listDiscussionAgents = ({
  data,
  signal,
}: ApiInput<z.input<typeof discussionAgentsInput>>) =>
  readResult(api.messaging["discussion-agents"].$get({ query: data }, { init: { signal } }));
export const addDiscussionAgent = ({
  data,
  signal,
}: ApiInput<z.input<typeof addDiscussionAgentInput>>) =>
  readResult(api.messaging["discussion-agents"].add.$post({ json: data }, { init: { signal } }));
export const removeDiscussionAgent = ({
  data,
  signal,
}: ApiInput<z.input<typeof removeDiscussionAgentInput>>) =>
  readResult(api.messaging["discussion-agents"].remove.$post({ json: data }, { init: { signal } }));
export const removeMember = ({ data, signal }: ApiInput<z.input<typeof removeMemberInput>>) =>
  readResult(api.messaging.members.remove.$post({ json: data }, { init: { signal } }));
export const editMessage = ({ data, signal }: ApiInput<z.input<typeof editMessageInput>>) =>
  readResult(api.messaging.messages.edit.$post({ json: data }, { init: { signal } }));
export const deleteMessage = ({ data, signal }: ApiInput<z.input<typeof messageTargetInput>>) =>
  readResult(api.messaging.messages.delete.$post({ json: data }, { init: { signal } }));
export const settleMessage = ({ data, signal }: ApiInput<z.input<typeof settleMessageInput>>) =>
  readResult(api.messaging.messages.settle.$post({ json: data }, { init: { signal } }));
export const moveThread = ({ data, signal }: ApiInput<z.input<typeof moveThreadInput>>) =>
  readResult(api.messaging.messages.move.$post({ json: data }, { init: { signal } }));
export const getProfile = ({ data, signal }: ApiInput<z.input<typeof profileInput>>) =>
  readResult(api.messaging.profiles.$get({ query: data }, { init: { signal } }));

export const listManagedConversations = ({
  data,
  signal,
}: ApiInput<z.input<typeof workspaceInput>>) =>
  readResult(api.messaging.conversations.managed.$get({ query: data }, { init: { signal } }));
export const listManagedMembers = ({
  data,
  signal,
}: ApiInput<z.input<typeof conversationTargetInput>>) =>
  readResult(
    api.messaging.conversations.managed.members.$get({ query: data }, { init: { signal } }),
  );
export const listMembers = ({ data, signal }: ApiInput<z.input<typeof conversationTargetInput>>) =>
  readResult(api.messaging.conversations.members.$get({ query: data }, { init: { signal } }));
export const getDeleteImpact = ({
  data,
  signal,
}: ApiInput<z.input<typeof conversationTargetInput>>) =>
  readResult(
    api.messaging.conversations["delete-impact"].$get({ query: data }, { init: { signal } }),
  );
export const joinConversation = ({
  data,
  signal,
}: ApiInput<z.input<typeof conversationTargetInput>>) =>
  readResult(api.messaging.conversations.join.$post({ json: data }, { init: { signal } }));
export const leaveConversation = ({ data, signal }: ApiInput<z.input<typeof leaveInput>>) =>
  readResult(api.messaging.conversations.leave.$post({ json: data }, { init: { signal } }));
export const transferOwnership = ({ data, signal }: ApiInput<z.input<typeof ownerInput>>) =>
  readResult(api.messaging.conversations.owner.$post({ json: data }, { init: { signal } }));
export const deleteConversation = ({
  data,
  signal,
}: ApiInput<z.input<typeof conversationTargetInput>>) =>
  readResult(api.messaging.conversations.delete.$post({ json: data }, { init: { signal } }));
