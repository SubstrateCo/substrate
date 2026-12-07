import type { SearchInput } from "./api/context";
import { queryKeys, type QueryScope } from "@/queries/keys";

export const messagingKeys = {
  all: (scope: QueryScope) => queryKeys.domain(scope, "messaging"),
  conversations: (scope: QueryScope, selectedId?: string) =>
    [...messagingKeys.all(scope), "conversations", selectedId ?? null] as const,
  members: (scope: QueryScope, conversationId: string) =>
    [...messagingKeys.all(scope), "members", conversationId] as const,
  /** Under the conversations, so every list refresh also refreshes the person's sections. */
  sidebarSections: (scope: QueryScope) =>
    [...messagingKeys.all(scope), "conversations", "sidebar-sections"] as const,
  threadFollowing: (scope: QueryScope, conversationId: string, threadId: string) =>
    [...messagingKeys.all(scope), "thread-following", conversationId, threadId] as const,
  links: (scope: QueryScope, conversationId: string) =>
    [...messagingKeys.all(scope), "links", conversationId] as const,
  discussionAgents: (scope: QueryScope, containerEntityId: string) =>
    [...messagingKeys.all(scope), "discussion-agents", containerEntityId] as const,
  messageLocation: (scope: QueryScope, messageId: string) =>
    [...messagingKeys.all(scope), "message-location", messageId] as const,
  /** Under the account's notification settings, so their realtime hint refreshes these too. */
  workspaceNotifications: (scope: QueryScope) =>
    [
      ...queryKeys.notificationPreferences(scope.userId),
      "workspace",
      scope.organizationId,
    ] as const,
  conversationNotifications: (scope: QueryScope, conversationId: string) =>
    [...messagingKeys.workspaceNotifications(scope), "conversation", conversationId] as const,
  unread: (scope: QueryScope) => [...messagingKeys.all(scope), "unread"] as const,
  messages: (scope: QueryScope, conversationId: string, threadId?: string) =>
    [...messagingKeys.all(scope), "messages", conversationId, threadId ?? null] as const,
  threadRoot: (scope: QueryScope, conversationId: string, threadId: string) =>
    [...messagingKeys.all(scope), "thread-root", conversationId, threadId] as const,
  context: (scope: QueryScope, conversationId: string, messageIds: readonly string[]) =>
    [...messagingKeys.all(scope), "context", conversationId, messageIds] as const,
  reactions: (scope: QueryScope, messageId: string, emoji: string) =>
    [...messagingKeys.all(scope), "reactions", messageId, emoji] as const,
  deleteImpact: (scope: QueryScope, conversationId: string) =>
    [...messagingKeys.all(scope), "delete-impact", conversationId] as const,
  managed: (scope: QueryScope) => [...messagingKeys.all(scope), "managed"] as const,
  profile: (scope: QueryScope, conversationId: string, actorId: string) =>
    [...messagingKeys.all(scope), "profile", conversationId, actorId] as const,
  target: (scope: QueryScope, conversationId: string, messageId: string) =>
    [...messagingKeys.all(scope), "target", conversationId, messageId] as const,
  apps: (scope: QueryScope) => [...messagingKeys.all(scope), "apps"] as const,
  sharing: (scope: QueryScope, conversationId: string) =>
    [...messagingKeys.all(scope), "sharing", conversationId] as const,
  sharingInbox: (scope: QueryScope) => [...messagingKeys.all(scope), "sharing-inbox"] as const,
  sharingInvitation: (scope: QueryScope, invitationId: string) =>
    [...messagingKeys.all(scope), "sharing-invitation", invitationId] as const,
  searchAll: (scope: QueryScope) => queryKeys.domain(scope, "search"),
  search: (scope: QueryScope, input: SearchInput) =>
    [...queryKeys.domain(scope, "search"), input] as const,
  people: (scope: QueryScope) => [...queryKeys.domain(scope, "people"), "list"] as const,
  agents: (scope: QueryScope) => [...queryKeys.account(scope.userId), "agents"] as const,
};
