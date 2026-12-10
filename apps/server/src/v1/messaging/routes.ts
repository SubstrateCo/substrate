import {
  conversationListInput,
  archiveChannelInput,
  conversationInput,
  messageListInput,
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
import { conversationLinksInput } from "@substrate/contracts/urls/input";
import { workspaceInput } from "@substrate/contracts/workspace";

import { respond, v } from "../../shared/http";
import type { ScopeEnv, Scopes } from "../../shared/scope/scope";
import type { MessagingService } from "./service";
import { Hono } from "hono";

export function createMessagingRoutes(services: MessagingService, scopes: Scopes) {
  return (
    new Hono<ScopeEnv>()
      .get(
        "/conversations",
        v("query", conversationListInput),
        scopes.workspace("query"),
        async (c) =>
          respond(c, await services.listConversations(c.var.scope, c.req.valid("query"))),
      )
      .post("/conversations", v("json", conversationInput), scopes.workspace("json"), async (c) =>
        respond(c, await services.createConversation(c.var.scope, c.req.valid("json"))),
      )
      .post(
        "/conversations/archive",
        v("json", archiveChannelInput),
        scopes.workspace("json"),
        async (c) =>
          respond(c, await services.setChannelArchived(c.var.scope, c.req.valid("json"))),
      )
      .get("/profiles", v("query", profileInput), scopes.workspace("query"), async (c) =>
        respond(c, await services.getProfile(c.var.scope, c.req.valid("query"))),
      )
      .get("/messages", v("query", messageListInput), scopes.workspace("query"), async (c) =>
        respond(c, await services.listMessages(c.var.scope, c.req.valid("query"))),
      )
      .get(
        "/messages/preview",
        v("query", conversationTargetInput),
        scopes.workspace("query"),
        async (c) =>
          respond(c, await services.listMessagePreview(c.var.scope, c.req.valid("query"))),
      )
      // The desktop host reads thread context for agents of any organization it is home for.
      .get("/host/messages", v("query", messageListInput), scopes.member("query"), async (c) =>
        respond(c, await services.listMessageTimes(c.var.scope, c.req.valid("query"))),
      )
      .get(
        "/messages/summary",
        v("query", messageSummaryInput),
        scopes.workspace("query"),
        async (c) => respond(c, await services.messageSummary(c.var.scope, c.req.valid("query"))),
      )
      .get("/links", v("query", conversationLinksInput), scopes.workspace("query"), async (c) =>
        respond(c, await services.listLinks(c.var.scope, c.req.valid("query"))),
      )
      .post("/messages", v("json", messageInput), scopes.workspace("json"), async (c) =>
        respond(c, await services.sendMessage(c.var.scope, c.req.valid("json"))),
      )
      .post("/messages/edit", v("json", editMessageInput), scopes.workspace("json"), async (c) =>
        respond(c, await services.editMessage(c.var.scope, c.req.valid("json"))),
      )
      .post(
        "/messages/delete",
        v("json", messageTargetInput),
        scopes.workspace("json"),
        async (c) => respond(c, await services.deleteMessage(c.var.scope, c.req.valid("json"))),
      )
      .post(
        "/messages/settle",
        v("json", settleMessageInput),
        scopes.workspace("json"),
        async (c) => respond(c, await services.settleMessage(c.var.scope, c.req.valid("json"))),
      )
      .post("/messages/move", v("json", moveThreadInput), scopes.workspace("json"), async (c) =>
        respond(c, await services.moveThread(c.var.scope, c.req.valid("json"))),
      )
      .get("/reactions", v("query", reactionListInput), scopes.workspace("query"), async (c) =>
        respond(c, await services.listReactions(c.var.scope, c.req.valid("query"))),
      )
      .post("/reactions", v("json", reactionInput), scopes.workspace("json"), async (c) =>
        respond(c, await services.toggleReaction(c.var.scope, c.req.valid("json"))),
      )
      .post("/members", v("json", membersInput), scopes.workspace("json"), async (c) =>
        respond(c, await services.addMembers(c.var.scope, c.req.valid("json"))),
      )
      .post("/members/remove", v("json", removeMemberInput), scopes.workspace("json"), async (c) =>
        respond(c, await services.removeMember(c.var.scope, c.req.valid("json"))),
      )
      .post("/agents/add", v("json", addAgentInput), scopes.workspace("json"), async (c) =>
        respond(c, await services.addAgent(c.var.scope, c.req.valid("json"))),
      )
      .post("/agents/remove", v("json", removeAgentInput), scopes.workspace("json"), async (c) =>
        respond(c, await services.removeAgent(c.var.scope, c.req.valid("json"))),
      )
      .get(
        "/conversations/members",
        v("query", conversationTargetInput),
        scopes.workspace("query"),
        async (c) => respond(c, await services.listMembers(c.var.scope, c.req.valid("query"))),
      )
      .get(
        "/discussion-agents",
        v("query", discussionAgentsInput),
        scopes.workspace("query"),
        async (c) =>
          respond(c, await services.listDiscussionAgents(c.var.scope, c.req.valid("query"))),
      )
      .post(
        "/discussion-agents/add",
        v("json", addDiscussionAgentInput),
        scopes.workspace("json"),
        async (c) =>
          respond(c, await services.addDiscussionAgent(c.var.scope, c.req.valid("json"))),
      )
      .post(
        "/discussion-agents/remove",
        v("json", removeDiscussionAgentInput),
        scopes.workspace("json"),
        async (c) =>
          respond(c, await services.removeDiscussionAgent(c.var.scope, c.req.valid("json"))),
      )
      .get(
        "/conversations/managed",
        v("query", workspaceInput),
        scopes.workspace("query"),
        async (c) =>
          respond(c, await services.listManagedConversations(c.var.scope, c.req.valid("query"))),
      )
      .get(
        "/conversations/managed/members",
        v("query", conversationTargetInput),
        scopes.workspace("query"),
        async (c) =>
          respond(c, await services.listManagedMembers(c.var.scope, c.req.valid("query"))),
      )
      .get(
        "/conversations/delete-impact",
        v("query", conversationTargetInput),
        scopes.workspace("query"),
        async (c) => respond(c, await services.deleteImpact(c.var.scope, c.req.valid("query"))),
      )
      .post(
        "/conversations/join",
        v("json", conversationTargetInput),
        scopes.workspace("json"),
        async (c) => respond(c, await services.joinConversation(c.var.scope, c.req.valid("json"))),
      )
      .post("/conversations/leave", v("json", leaveInput), scopes.workspace("json"), async (c) =>
        respond(c, await services.leaveConversation(c.var.scope, c.req.valid("json"))),
      )
      .post("/conversations/owner", v("json", ownerInput), scopes.workspace("json"), async (c) =>
        respond(c, await services.transferOwnership(c.var.scope, c.req.valid("json"))),
      )
      .post(
        "/conversations/delete",
        v("json", conversationTargetInput),
        scopes.workspace("json"),
        async (c) =>
          respond(c, await services.deleteConversation(c.var.scope, c.req.valid("json"))),
      )
  );
}
