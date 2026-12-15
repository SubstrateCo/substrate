import type {
  conversationListInput,
  archiveChannelInput,
  messageListInput,
  threadPreviewInput,
  conversationInput,
  messageInput,
  reactionInput,
  reactionListInput,
  membersInput,
  profileInput,
  conversationTargetInput,
  leaveInput,
  ownerInput,
  addAgentInput,
  removeAgentInput,
  removeMemberInput,
  discussionAgentsInput,
  addDiscussionAgentInput,
  removeDiscussionAgentInput,
  messageTargetInput,
  messageSummaryInput,
  editMessageInput,
  settleMessageInput,
  moveThreadInput,
} from "@substrate/contracts/messaging/input";
import type { conversationLinksInput } from "@substrate/contracts/urls/input";
import type { workspaceInput } from "@substrate/contracts/workspace";

import type { createCommittedPublisher } from "../../shared/committed";
import type { UserScope, WorkspaceScope } from "../../shared/scope/types";
import { ServiceError, serviceResult } from "../../shared/service-result";
import { contentLinks } from "./link-content";
import type { z } from "zod";

export function createMessagingService({
  publish,
}: {
  publish: ReturnType<typeof createCommittedPublisher>;
}) {
  return {
    recentShareChannels(this: void, scope: UserScope) {
      return serviceResult(() => scope.owner.recentShareChannels());
    },
    setChannelArchived(
      this: void,
      scope: WorkspaceScope,
      input: z.output<typeof archiveChannelInput>,
    ) {
      return serviceResult(async () =>
        publish(
          await scope.repositories.messaging.setChannelArchived(
            input.conversationId,
            input.archived,
          ),
        ),
      );
    },
    editMessage(this: void, scope: WorkspaceScope, input: z.output<typeof editMessageInput>) {
      return serviceResult(async () =>
        publish(await scope.repositories.messaging.editMessage(input.messageId, input.body)),
      );
    },
    deleteMessage(this: void, scope: WorkspaceScope, input: z.output<typeof messageTargetInput>) {
      return serviceResult(async () =>
        publish(await scope.repositories.messaging.deleteMessage(input.messageId)),
      );
    },
    settleMessage(this: void, scope: WorkspaceScope, input: z.output<typeof settleMessageInput>) {
      const { messaging } = scope.repositories;
      return serviceResult(async () =>
        publish(
          await (input.settled
            ? messaging.settleMessage(input.messageId)
            : messaging.reopenMessage(input.messageId)),
        ),
      );
    },
    moveThread(this: void, scope: WorkspaceScope, input: z.output<typeof moveThreadInput>) {
      return serviceResult(async () =>
        publish(
          await scope.repositories.messaging.moveThread(
            input.messageId,
            input.conversationId,
            input.threadId,
          ),
        ),
      );
    },
    removeMember(this: void, scope: WorkspaceScope, input: z.output<typeof removeMemberInput>) {
      return serviceResult(async () =>
        publish(
          await scope.repositories.messaging.removeMember(input.conversationId, input.actorId),
        ),
      );
    },
    listConversations(
      this: void,
      scope: WorkspaceScope,
      input: z.output<typeof conversationListInput>,
    ) {
      return serviceResult(() =>
        scope.repositories.messaging.listConversations(input.conversationId, input.state),
      );
    },
    listMembers(
      this: void,
      scope: WorkspaceScope,
      input: z.output<typeof conversationTargetInput>,
    ) {
      return serviceResult(() => scope.repositories.messaging.listMembers(input.conversationId));
    },
    listMessages(this: void, scope: WorkspaceScope, input: z.output<typeof messageListInput>) {
      return serviceResult(() =>
        scope.repositories.messaging.listMessages(input.conversationId, input.threadId, input),
      );
    },
    listMessagePreview(
      this: void,
      scope: WorkspaceScope,
      input: z.output<typeof conversationTargetInput>,
    ) {
      return serviceResult(() =>
        scope.repositories.messaging.listMessagePreview(input.conversationId),
      );
    },
    listThreadPreview(
      this: void,
      scope: WorkspaceScope,
      input: z.output<typeof threadPreviewInput>,
    ) {
      return serviceResult(() =>
        scope.repositories.messaging.listThreadPreview(input.conversationId, input.threadId),
      );
    },
    /** The host compares only IDs and times with its session's cursor; it reads bodies as sources. */
    listMessageTimes(this: void, scope: WorkspaceScope, input: z.output<typeof messageListInput>) {
      return serviceResult(() =>
        scope.repositories.messaging.listMessageTimes(input.conversationId, input.threadId, input),
      );
    },
    messageSummary(this: void, scope: WorkspaceScope, input: z.output<typeof messageSummaryInput>) {
      return serviceResult(() =>
        scope.repositories.messaging.messageSummary(input.conversationId, input.messageId),
      );
    },
    listLinks(this: void, scope: WorkspaceScope, input: z.output<typeof conversationLinksInput>) {
      return serviceResult(async () => {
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
      });
    },
    getProfile(this: void, scope: WorkspaceScope, input: z.output<typeof profileInput>) {
      return serviceResult(() =>
        scope.repositories.messaging.getProfile(input.conversationId, input.actorId),
      );
    },
    createConversation(
      this: void,
      scope: WorkspaceScope,
      input: z.output<typeof conversationInput>,
    ) {
      return serviceResult(async () =>
        publish(await scope.repositories.messaging.createConversation(input)),
      );
    },
    sendMessage(this: void, scope: WorkspaceScope, input: z.output<typeof messageInput>) {
      return serviceResult(async () => {
        if (input.expectedUserId && input.expectedUserId !== scope.userId)
          throw new ServiceError(
            "FORBIDDEN",
            "The signed-in account changed. Reload before sending.",
          );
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
      });
    },
    addAgent(this: void, scope: WorkspaceScope, input: z.output<typeof addAgentInput>) {
      return serviceResult(async () =>
        publish(await scope.repositories.messaging.addAgent(input.conversationId, input.agentId)),
      );
    },
    removeAgent(this: void, scope: WorkspaceScope, input: z.output<typeof removeAgentInput>) {
      return serviceResult(async () =>
        publish(
          await scope.repositories.messaging.removeAgent(input.conversationId, input.actorId),
        ),
      );
    },
    listDiscussionAgents(
      this: void,
      scope: WorkspaceScope,
      input: z.output<typeof discussionAgentsInput>,
    ) {
      return serviceResult(() =>
        scope.repositories.messaging.listDiscussionAgents(input.containerEntityId),
      );
    },
    addDiscussionAgent(
      this: void,
      scope: WorkspaceScope,
      input: z.output<typeof addDiscussionAgentInput>,
    ) {
      return serviceResult(async () =>
        publish(
          await scope.repositories.messaging.addDiscussionAgent(
            input.containerEntityId,
            input.agentId,
          ),
        ),
      );
    },
    removeDiscussionAgent(
      this: void,
      scope: WorkspaceScope,
      input: z.output<typeof removeDiscussionAgentInput>,
    ) {
      return serviceResult(async () =>
        publish(
          await scope.repositories.messaging.removeDiscussionAgent(
            input.containerEntityId,
            input.actorId,
          ),
        ),
      );
    },
    listReactions(this: void, scope: WorkspaceScope, input: z.output<typeof reactionListInput>) {
      return serviceResult(() =>
        scope.repositories.messaging.listReactions(input.messageId, input),
      );
    },
    toggleReaction(this: void, scope: WorkspaceScope, input: z.output<typeof reactionInput>) {
      return serviceResult(async () =>
        publish(await scope.repositories.messaging.toggleReaction(input.messageId, input.emoji)),
      );
    },
    addMembers(this: void, scope: WorkspaceScope, input: z.output<typeof membersInput>) {
      return serviceResult(async () =>
        publish(await scope.repositories.messaging.addMembers(input.conversationId, input.emails)),
      );
    },
    listManagedConversations(
      this: void,
      scope: WorkspaceScope,
      _input: z.output<typeof workspaceInput>,
    ) {
      return serviceResult(() => scope.repositories.messaging.listManagedConversations());
    },
    listManagedMembers(
      this: void,
      scope: WorkspaceScope,
      input: z.output<typeof conversationTargetInput>,
    ) {
      return serviceResult(() =>
        scope.repositories.messaging.listManagedMembers(input.conversationId),
      );
    },
    joinConversation(
      this: void,
      scope: WorkspaceScope,
      input: z.output<typeof conversationTargetInput>,
    ) {
      return serviceResult(async () => {
        const { changed: _, ...result } = await publish(
          await scope.repositories.messaging.joinConversation(input.conversationId),
        );
        return result;
      });
    },
    leaveConversation(this: void, scope: WorkspaceScope, input: z.output<typeof leaveInput>) {
      return serviceResult(async () =>
        publish(
          await scope.repositories.messaging.leaveConversation(
            input.conversationId,
            input.newOwnerUserId,
          ),
        ),
      );
    },
    transferOwnership(this: void, scope: WorkspaceScope, input: z.output<typeof ownerInput>) {
      return serviceResult(async () =>
        publish(
          await scope.repositories.messaging.transferOwnership(input.conversationId, input.userId),
        ),
      );
    },
    deleteImpact(
      this: void,
      scope: WorkspaceScope,
      input: z.output<typeof conversationTargetInput>,
    ) {
      return serviceResult(() => scope.repositories.messaging.deleteImpact(input.conversationId));
    },
    deleteConversation(
      this: void,
      scope: WorkspaceScope,
      input: z.output<typeof conversationTargetInput>,
    ) {
      return serviceResult(async () => {
        await publish(await scope.repositories.messaging.deleteConversation(input.conversationId));
        return { deleted: true };
      });
    },
  };
}
export type MessagingService = ReturnType<typeof createMessagingService>;
