import {
  addAgentInput,
  addDiscussionAgentInput,
  archiveChannelInput,
  conversationInput,
  conversationListInput,
  conversationTargetInput,
  discussionAgentsInput,
  editMessageInput,
  leaveInput,
  membersInput,
  messageInput,
  messageListInput,
  messageSummaryInput,
  messageTargetInput,
  moveThreadInput,
  ownerInput,
  profileInput,
  reactionInput,
  reactionListInput,
  removeAgentInput,
  removeDiscussionAgentInput,
  removeMemberInput,
  settleMessageInput,
  threadPreviewInput,
} from "@substrate/contracts/messaging/input";
import { conversationLinksInput } from "@substrate/contracts/urls/input";
import { workspaceInput } from "@substrate/contracts/workspace";

import type { Endpoints } from "../../shared/endpoint";
import { listConversationLinks, sendConversationMessage } from "./service";
import { Hono } from "hono";

export function createMessagingRoutes(ep: Endpoints) {
  return (
    new Hono()
      .get("/recent-channels", ...ep.user((s) => s.owner.recentShareChannels()))
      .get(
        "/conversations",
        ...ep.workspace("query", conversationListInput, (s, input) =>
          s.repositories.messaging.listConversations(input.conversationId, input.state),
        ),
      )
      .post(
        "/conversations",
        ...ep.workspaceWrite("json", conversationInput, (s, input) =>
          s.repositories.messaging.createConversation(input),
        ),
      )
      .post(
        "/conversations/archive",
        ...ep.workspaceWrite("json", archiveChannelInput, (s, input) =>
          s.repositories.messaging.setChannelArchived(input.conversationId, input.archived),
        ),
      )
      .get(
        "/profiles",
        ...ep.workspace("query", profileInput, (s, input) =>
          s.repositories.messaging.getProfile(input.conversationId, input.actorId),
        ),
      )
      .get(
        "/messages",
        ...ep.workspace("query", messageListInput, (s, input) =>
          s.repositories.messaging.listMessages(input.conversationId, input.threadId, input),
        ),
      )
      .get(
        "/messages/preview",
        ...ep.workspace("query", conversationTargetInput, (s, input) =>
          s.repositories.messaging.listMessagePreview(input.conversationId),
        ),
      )
      .get(
        "/messages/thread-preview",
        ...ep.workspace("query", threadPreviewInput, (s, input) =>
          s.repositories.messaging.listThreadPreview(input.conversationId, input.threadId),
        ),
      )
      // The host compares only IDs and times with its session's cursor; it reads bodies as sources.
      .get(
        "/host/messages",
        ...ep.member("query", messageListInput, (s, input) =>
          s.repositories.messaging.listMessageTimes(input.conversationId, input.threadId, input),
        ),
      )
      .get(
        "/messages/summary",
        ...ep.workspace("query", messageSummaryInput, (s, input) =>
          s.repositories.messaging.messageSummary(input.conversationId, input.messageId),
        ),
      )
      .get("/links", ...ep.workspace("query", conversationLinksInput, listConversationLinks))
      .post(
        "/messages",
        ...ep.workspace("json", messageInput, (s, input) =>
          sendConversationMessage(s, input, ep.publish),
        ),
      )
      .post(
        "/messages/edit",
        ...ep.workspaceWrite("json", editMessageInput, (s, input) =>
          s.repositories.messaging.editMessage(input.messageId, input.body),
        ),
      )
      .post(
        "/messages/delete",
        ...ep.workspaceWrite("json", messageTargetInput, (s, input) =>
          s.repositories.messaging.deleteMessage(input.messageId),
        ),
      )
      .post(
        "/messages/settle",
        ...ep.workspaceWrite("json", settleMessageInput, (s, input) =>
          input.settled
            ? s.repositories.messaging.settleMessage(input.messageId)
            : s.repositories.messaging.reopenMessage(input.messageId),
        ),
      )
      .post(
        "/messages/move",
        ...ep.workspaceWrite("json", moveThreadInput, (s, input) =>
          s.repositories.messaging.moveThread(
            input.messageId,
            input.conversationId,
            input.threadId,
          ),
        ),
      )
      .get(
        "/reactions",
        ...ep.workspace("query", reactionListInput, (s, input) =>
          s.repositories.messaging.listReactions(input.messageId, input),
        ),
      )
      .post(
        "/reactions",
        ...ep.workspaceWrite("json", reactionInput, (s, input) =>
          s.repositories.messaging.toggleReaction(input.messageId, input.emoji),
        ),
      )
      .post(
        "/members",
        ...ep.workspaceWrite("json", membersInput, (s, input) =>
          s.repositories.messaging.addMembers(input.conversationId, input.emails),
        ),
      )
      .post(
        "/members/remove",
        ...ep.workspaceWrite("json", removeMemberInput, (s, input) =>
          s.repositories.messaging.removeMember(input.conversationId, input.actorId),
        ),
      )
      .post(
        "/agents/add",
        ...ep.workspaceWrite("json", addAgentInput, (s, input) =>
          s.repositories.messaging.addAgent(input.conversationId, input.agentId),
        ),
      )
      .post(
        "/agents/remove",
        ...ep.workspaceWrite("json", removeAgentInput, (s, input) =>
          s.repositories.messaging.removeAgent(input.conversationId, input.actorId),
        ),
      )
      .get(
        "/conversations/members",
        ...ep.workspace("query", conversationTargetInput, (s, input) =>
          s.repositories.messaging.listMembers(input.conversationId),
        ),
      )
      .get(
        "/discussion-agents",
        ...ep.workspace("query", discussionAgentsInput, (s, input) =>
          s.repositories.messaging.listDiscussionAgents(input.containerEntityId),
        ),
      )
      .post(
        "/discussion-agents/add",
        ...ep.workspaceWrite("json", addDiscussionAgentInput, (s, input) =>
          s.repositories.messaging.addDiscussionAgent(input.containerEntityId, input.agentId),
        ),
      )
      .post(
        "/discussion-agents/remove",
        ...ep.workspaceWrite("json", removeDiscussionAgentInput, (s, input) =>
          s.repositories.messaging.removeDiscussionAgent(input.containerEntityId, input.actorId),
        ),
      )
      .get(
        "/conversations/managed",
        ...ep.workspace("query", workspaceInput, (s) =>
          s.repositories.messaging.listManagedConversations(),
        ),
      )
      .get(
        "/conversations/managed/members",
        ...ep.workspace("query", conversationTargetInput, (s, input) =>
          s.repositories.messaging.listManagedMembers(input.conversationId),
        ),
      )
      .get(
        "/conversations/delete-impact",
        ...ep.workspace("query", conversationTargetInput, (s, input) =>
          s.repositories.messaging.deleteImpact(input.conversationId),
        ),
      )
      .post(
        "/conversations/join",
        ...ep.workspace("json", conversationTargetInput, async (s, input) => {
          const { changed: _, ...result } = await ep.publish(
            await s.repositories.messaging.joinConversation(input.conversationId),
          );
          return result;
        }),
      )
      .post(
        "/conversations/leave",
        ...ep.workspaceWrite("json", leaveInput, (s, input) =>
          s.repositories.messaging.leaveConversation(input.conversationId, input.newOwnerUserId),
        ),
      )
      .post(
        "/conversations/owner",
        ...ep.workspaceWrite("json", ownerInput, (s, input) =>
          s.repositories.messaging.transferOwnership(input.conversationId, input.userId),
        ),
      )
      .post(
        "/conversations/delete",
        ...ep.workspace("json", conversationTargetInput, async (s, input) => {
          await ep.publish(await s.repositories.messaging.deleteConversation(input.conversationId));
          return { deleted: true };
        }),
      )
  );
}
