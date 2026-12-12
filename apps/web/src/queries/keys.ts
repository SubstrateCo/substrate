import type { NotificationFilter } from "@substrate/contracts/context/notification-groups";
import type { RecordArchiveView } from "@substrate/contracts/workspace";

import { partialMatchKey, type QueryKey } from "@tanstack/react-query";

export const queryKeys = {
  meetings: (organizationId: string) =>
    [...queryKeys.organization(organizationId), "meetings"] as const,
  meeting: (organizationId: string, conversationId: string, threadId?: string) =>
    [
      ...queryKeys.meetings(organizationId),
      conversationId,
      ...(threadId ? ["thread", threadId] : []),
    ] as const,
  meetingRings: (organizationId: string) =>
    [...queryKeys.meetings(organizationId), "rings"] as const,
  meetingRingInbox: (organizationId: string) =>
    [...queryKeys.meetingRings(organizationId), "inbox"] as const,
  meetingRingList: (organizationId: string, conversationId: string, callId?: string) =>
    [
      ...queryKeys.meetingRings(organizationId),
      conversationId,
      ...(callId ? [callId] : []),
    ] as const,
  linkMetadata: (organizationId: string, href: string) =>
    [...queryKeys.organization(organizationId), "link-metadata", href.split("#", 1)[0]!] as const,
  presence: (organizationId: string) =>
    [...queryKeys.organization(organizationId), "presence"] as const,
  presencePreferences: (organizationId: string) =>
    [...queryKeys.presence(organizationId), "preferences"] as const,
  presenceSnapshot: (organizationId: string) =>
    [...queryKeys.presence(organizationId), "snapshot"] as const,
  /** The watched people who are in a call. The realtime presence subscription writes it. */
  presenceCalls: (organizationId: string) =>
    [...queryKeys.presence(organizationId), "calls"] as const,
  /** Where one person's call is, as the viewer may see it. */
  presenceCall: (organizationId: string, actorId: string) =>
    [...queryKeys.presence(organizationId), "call", actorId] as const,
  connections: (organizationId: string) =>
    [...queryKeys.organization(organizationId), "connections"] as const,
  fileLibrary: (organizationId: string) =>
    [...queryKeys.organization(organizationId), "file-library"] as const,
  /** No hint covers it: other people's uploads change it. */
  fileStorage: (organizationId: string) =>
    [...queryKeys.organization(organizationId), "file-storage"] as const,
  managedResources: (organizationId: string) =>
    [...queryKeys.organization(organizationId), "managed-resources"] as const,
  tables: (organizationId: string) =>
    [...queryKeys.organization(organizationId), "tables"] as const,
  interfaces: (organizationId: string) =>
    [...queryKeys.organization(organizationId), "interfaces"] as const,
  organizationApps: (organizationId: string, userId?: string) =>
    [...queryKeys.organization(organizationId), "apps", ...(userId ? [userId] : [])] as const,
  messageUnread: (organizationId: string) =>
    [...queryKeys.messaging(organizationId), "unread"] as const,
  threadFollowing: (organizationId: string, conversationId?: string, threadId?: string) =>
    [
      ...queryKeys.messaging(organizationId),
      "thread-following",
      ...(conversationId && threadId ? [conversationId, threadId] : []),
    ] as const,
  desktopRelease: ["desktop", "release"] as const,
  desktopSettings: ["desktop", "settings"] as const,
  desktopDictation: ["desktop", "dictation"] as const,
  desktopShortcuts: ["desktop", "shortcuts"] as const,
  sharingInvitations: ["sharing-invitations"] as const,
  session: ["auth", "session"] as const,
  user: (userId: string) => ["users", userId] as const,
  incomingShare: (userId: string, draftId: string) =>
    [...queryKeys.user(userId), "incoming-share", draftId] as const,
  recentShareChannels: (userId: string) =>
    [...queryKeys.user(userId), "recent-share-channels"] as const,
  attention: (userId: string) => [...queryKeys.user(userId), "attention"] as const,
  /** Under attention, so every change that refreshes the count refreshes the list. */
  attentionFocus: (userId: string, organizationId: string) =>
    [...queryKeys.attention(userId), "focus", organizationId] as const,
  mail: (userId: string, organizationId: string) =>
    [...queryKeys.user(userId), "mail", organizationId] as const,
  agents: (userId: string) => [...queryKeys.user(userId), "agents"] as const,
  skillCatalog: (userId: string, query: string) =>
    [...queryKeys.agents(userId), "skill-catalog", query] as const,
  skillPackages: (userId: string, organizationId: string, agentId: string, harness: string) =>
    [
      ...queryKeys.localAgentConfiguration(userId, organizationId, agentId, harness),
      "packages",
    ] as const,
  skillSource: (userId: string, organizationId: string, agentId: string, source: string) =>
    [...queryKeys.agents(userId), organizationId, agentId, "skill-source", source] as const,
  notificationPreferences: (userId: string) =>
    [...queryKeys.user(userId), "notification-preferences"] as const,
  workspaceNotificationPreferences: (userId: string, organizationId: string) =>
    [...queryKeys.notificationPreferences(userId), organizationId, "workspace"] as const,
  conversationNotificationPreferences: (
    userId: string,
    organizationId: string,
    conversationId: string,
  ) =>
    [
      ...queryKeys.notificationPreferences(userId),
      organizationId,
      "conversation",
      conversationId,
    ] as const,
  // This browser's push subscription, which only this browser knows.
  pushState: (userId: string) => [...queryKeys.user(userId), "push-state"] as const,
  allHarnessModels: (userId: string) => [...queryKeys.user(userId), "harness-models"] as const,
  harnessModels: (userId: string, organizationId: string, harness: string, agentId?: string) =>
    [...queryKeys.allHarnessModels(userId), organizationId, harness, agentId ?? ""] as const,
  allHarnessStatus: (userId: string) => [...queryKeys.user(userId), "harness-status"] as const,
  allHarnessSignIns: (userId: string) => [...queryKeys.user(userId), "harness-sign-in"] as const,
  harnessSignIn: (userId: string, organizationId: string, loginId: string) =>
    [...queryKeys.allHarnessSignIns(userId), organizationId, loginId] as const,
  allHarnessInstalls: (userId: string) => [...queryKeys.user(userId), "harness-install"] as const,
  harnessInstall: (userId: string, organizationId: string, jobId: string) =>
    [...queryKeys.allHarnessInstalls(userId), organizationId, jobId] as const,
  harnessStatus: (userId: string, organizationId: string) =>
    [...queryKeys.allHarnessStatus(userId), organizationId] as const,
  localAgentConfigurations: (userId: string) =>
    [...queryKeys.user(userId), "local-agent-configuration"] as const,
  localAgentConfiguration: (
    userId: string,
    organizationId: string,
    agentId: string,
    harness: string,
  ) => [...queryKeys.localAgentConfigurations(userId), organizationId, agentId, harness] as const,
  allMcpConnections: (userId: string) => [...queryKeys.user(userId), "mcp-connections"] as const,
  mcpConnections: (userId: string, organizationId: string) =>
    [...queryKeys.allMcpConnections(userId), organizationId] as const,
  mcpCatalogLogos: (userId: string) => [...queryKeys.user(userId), "mcp-catalog-logos"] as const,
  allMcpConnectionTests: (userId: string) =>
    [...queryKeys.user(userId), "mcp-connection-test"] as const,
  mcpConnectionTest: (userId: string, organizationId: string, connectionId: string) =>
    [...queryKeys.allMcpConnectionTests(userId), organizationId, connectionId] as const,
  agentWork: (userId: string, organizationId?: string) =>
    [...queryKeys.user(userId), "agent-work", ...(organizationId ? [organizationId] : [])] as const,
  agentWorkStatus: (userId: string, organizationId: string) =>
    [...queryKeys.agentWork(userId, organizationId), "status"] as const,
  agentWorkNeedsYou: (userId: string, organizationId: string) =>
    [...queryKeys.agentWork(userId, organizationId), "needs-you"] as const,
  agentWorkConversation: (userId: string, organizationId: string, conversationId: string) =>
    [...queryKeys.agentWork(userId, organizationId), "conversation", conversationId] as const,
  agentWorkActivity: (userId: string, organizationId: string, agentId: string) =>
    [...queryKeys.agentWork(userId, organizationId), "activity", agentId] as const,
  routineOverview: (userId: string, organizationId: string, agentIds: string[], since?: string) =>
    [
      ...queryKeys.agentWork(userId, organizationId),
      "activity",
      "routines-overview",
      agentIds,
      since,
    ] as const,
  agentWorkTurn: (userId: string, organizationId: string, turnId: string) =>
    [...queryKeys.agentWork(userId, organizationId), "turn", turnId] as const,
  agentWorkRoutines: (userId: string, organizationId: string, agentId: string) =>
    [...queryKeys.agentWork(userId, organizationId), "routines", agentId] as const,
  agentWorkSubscriptions: (userId: string, organizationId: string, agentId: string) =>
    [...queryKeys.agentWork(userId, organizationId), "subscriptions", agentId] as const,
  agentWorkActivityViews: (userId: string, organizationId: string) =>
    (["status", "conversation", "activity", "turn"] as const).map(
      (view) => [...queryKeys.agentWork(userId, organizationId), view] as const,
    ),
  agentWorkLocal: (userId: string, organizationId?: string) =>
    [
      ...queryKeys.user(userId),
      "agent-work-local",
      ...(organizationId ? [organizationId] : []),
    ] as const,
  agentWorkHomed: (userId: string, organizationId: string) =>
    [...queryKeys.agentWorkLocal(userId, organizationId), "homed"] as const,
  agentWorkMemory: (userId: string, organizationId: string, agentId: string) =>
    [...queryKeys.agentWorkLocal(userId, organizationId), "memory", agentId] as const,
  agentWorkTurnEvents: (userId: string, organizationId: string, turnId: string) =>
    [...queryKeys.agentWorkLocal(userId, organizationId), "turn", turnId] as const,
  /** Not under the turn's events: a run appears only when an attempt begins, not per event. */
  agentWorkTurnRuns: (userId: string, organizationId: string, turnId: string) =>
    [...queryKeys.agentWorkLocal(userId, organizationId), "turn-runs", turnId] as const,
  context: (organizationId: string) =>
    [...queryKeys.organization(organizationId), "context"] as const,
  messageTargets: (organizationId: string, conversationId?: string) =>
    [
      ...queryKeys.context(organizationId),
      "target",
      ...(conversationId ? [conversationId] : []),
    ] as const,
  messageLocation: (organizationId: string, messageId: string) =>
    [...queryKeys.context(organizationId), "message-location", messageId] as const,
  recordLabels: (organizationId: string, ids?: readonly string[]) =>
    [...queryKeys.context(organizationId), "record-labels", ...(ids ? [ids] : [])] as const,
  related: (organizationId: string, entityId?: string) =>
    [...queryKeys.context(organizationId), "related", ...(entityId ? [entityId] : [])] as const,
  responsible: (organizationId: string) =>
    [...queryKeys.context(organizationId), "responsible"] as const,
  recordDiscussion: (organizationId: string, entityId?: string) =>
    [...queryKeys.context(organizationId), "discussion", ...(entityId ? [entityId] : [])] as const,
  recordFollowing: (organizationId: string, entityId: string) =>
    [...queryKeys.recordDiscussion(organizationId, entityId), "following"] as const,
  activity: (organizationId: string, entityId?: string) =>
    [...queryKeys.context(organizationId), "activity", ...(entityId ? [entityId] : [])] as const,
  messagePages: (organizationId: string, conversationId?: string) =>
    [
      ...queryKeys.context(organizationId),
      "message-pages",
      ...(conversationId ? [conversationId] : []),
    ] as const,
  messagePage: (organizationId: string, conversationId: string, messageIds: string[]) =>
    [...queryKeys.messagePages(organizationId, conversationId), messageIds] as const,
  messagePageIds: (queryKey: readonly unknown[]): unknown[] => {
    const ids = queryKey[queryKeys.messagePages("organization", "conversation").length];
    return Array.isArray(ids) ? ids : [];
  },
  notifications: (organizationId: string) =>
    [...queryKeys.context(organizationId), "notifications"] as const,
  notificationUnread: (organizationId: string) =>
    [...queryKeys.notifications(organizationId), "unread-status"] as const,
  notificationGroupLists: (organizationId: string) =>
    [...queryKeys.notifications(organizationId), "groups"] as const,
  notificationGroups: (organizationId: string, filter: NotificationFilter, kinds?: string) =>
    [
      ...queryKeys.notificationGroupLists(organizationId),
      filter,
      ...(kinds ? [kinds] : []),
    ] as const,
  notificationEvents: (organizationId: string, groupKey?: string, kinds?: string) =>
    [
      ...queryKeys.notifications(organizationId),
      "events",
      ...(groupKey ? [groupKey] : []),
      ...(kinds ? [kinds] : []),
    ] as const,
  search: (organizationId: string) => [...queryKeys.context(organizationId), "search"] as const,
  searchPages: (organizationId: string) =>
    [...queryKeys.context(organizationId), "search-pages"] as const,
  searches: (organizationId: string) =>
    [queryKeys.search(organizationId), queryKeys.searchPages(organizationId)] as const,
  organizations: ["organizations", "list"] as const,
  userInvitations: ["invitations", "user"] as const,
  organization: (organizationId: string) => ["organizations", organizationId] as const,
  organizationDetail: (organizationId: string) =>
    [...queryKeys.organization(organizationId), "detail"] as const,
  organizationSummary: (organizationId: string) =>
    [...queryKeys.organizationDetail(organizationId), "summary"] as const,
  organizationPeople: (organizationId: string) =>
    [...queryKeys.organizationDetail(organizationId), "people"] as const,
  /** Under the detail key, so organization and access hints refresh it with the workspace. */
  organizationBilling: (organizationId: string) =>
    [...queryKeys.organizationDetail(organizationId), "billing"] as const,
  invitations: (organizationId: string) =>
    [...queryKeys.organization(organizationId), "invitations"] as const,
  invitation: (invitationId: string) => ["invitations", invitationId] as const,
  tasks: (organizationId: string) => [...queryKeys.organization(organizationId), "tasks"] as const,
  taskInspector: (organizationId: string, projectEntityId: string, taskEntityId?: string) =>
    [
      ...queryKeys.tasks(organizationId),
      "inspector",
      projectEntityId,
      ...(taskEntityId ? [taskEntityId] : []),
    ] as const,
  crm: (organizationId: string) => [...queryKeys.organization(organizationId), "crm"] as const,
  contacts: (organizationId: string) =>
    [...queryKeys.organization(organizationId), "contacts"] as const,
  calendar: (organizationId: string) =>
    [...queryKeys.organization(organizationId), "calendar"] as const,
  calendarSettings: (organizationId: string) =>
    [...queryKeys.calendar(organizationId), "settings"] as const,
  calendarEvents: (organizationId: string) =>
    [...queryKeys.calendar(organizationId), "events"] as const,
  calendarEvent: (organizationId: string, entityId: string) =>
    [...queryKeys.calendar(organizationId), "event", entityId] as const,
  contactInteractions: (organizationId: string) =>
    [...queryKeys.context(organizationId), "contact-interactions"] as const,
  crmList: (
    organizationId: string,
    kind: string,
    search: string,
    archived: boolean,
    afterEntityId?: string,
  ) =>
    [
      ...queryKeys.crm(organizationId),
      kind,
      "list",
      search,
      archived,
      afterEntityId ?? "",
    ] as const,
  crmRecord: (organizationId: string, kind: string, entityId: string) =>
    [...queryKeys.crm(organizationId), kind, entityId] as const,
  crmPipeline: (organizationId: string) => [...queryKeys.crm(organizationId), "pipeline"] as const,
  projects: (organizationId: string) => [...queryKeys.tasks(organizationId), "projects"] as const,
  archivedProjects: (organizationId: string) =>
    [...queryKeys.projects(organizationId), "archived"] as const,
  projectDetails: (organizationId: string) =>
    [...queryKeys.tasks(organizationId), "project"] as const,
  project: (organizationId: string, projectEntityId: string) =>
    [...queryKeys.projectDetails(organizationId), projectEntityId] as const,
  projectEntityId: (queryKey: readonly unknown[]) => queryKey[queryKeys.projectDetails("").length],
  /** A project's archived tasks, which its detail leaves out; not under the detail's key. */
  projectArchivedTasks: (organizationId: string, projectEntityId: string) =>
    [...queryKeys.tasks(organizationId), "archived-tasks", projectEntityId] as const,
  /** Tasks the project detail does not list, read by ID, such as an archived task opened. */
  projectTask: (organizationId: string, projectEntityId: string, taskEntityId: string) =>
    [...queryKeys.tasks(organizationId), "project-task", projectEntityId, taskEntityId] as const,
  taskLocation: (organizationId: string, taskEntityId: string) =>
    [...queryKeys.tasks(organizationId), "location", taskEntityId] as const,
  /** One task's own read: its description, which the project detail leaves out. */
  task: (organizationId: string, taskEntityId: string) =>
    [...queryKeys.tasks(organizationId), "task", taskEntityId] as const,
  recordAttachments: (organizationId: string, entityId?: string) =>
    [
      ...queryKeys.organization(organizationId),
      "attachments",
      ...(entityId ? [entityId] : []),
    ] as const,
  taskSourceAttachments: (organizationId: string, projectEntityId: string, taskEntityId: string) =>
    [
      ...queryKeys.recordAttachments(organizationId, taskEntityId),
      "source",
      projectEntityId,
    ] as const,
  messaging: (organizationId: string) =>
    [...queryKeys.organization(organizationId), "messaging"] as const,
  conversations: (organizationId: string) =>
    [...queryKeys.messaging(organizationId), "conversations"] as const,
  conversationList: (
    organizationId: string,
    conversationId?: string,
    state: RecordArchiveView = "active",
  ) =>
    [
      ...queryKeys.conversations(organizationId),
      ...(conversationId ? ["selected", conversationId] : []),
      ...(!conversationId && state === "archived" ? ["archived"] : []),
    ] as const,
  managedConversations: (organizationId: string) =>
    [...queryKeys.conversations(organizationId), "managed"] as const,
  conversationMembers: (organizationId: string, conversationId: string) =>
    [...queryKeys.conversations(organizationId), "members", conversationId] as const,
  /** Under the conversations, so every list refresh also refreshes the person's sections. */
  sidebarSections: (organizationId: string) =>
    [...queryKeys.conversations(organizationId), "sidebar-sections"] as const,
  conversationSharing: (organizationId: string, conversationId?: string) =>
    [
      ...queryKeys.conversations(organizationId),
      "sharing",
      ...(conversationId ? [conversationId] : []),
    ] as const,
  deleteImpact: (organizationId: string, conversationId: string) =>
    [...queryKeys.conversations(organizationId), "delete-impact", conversationId] as const,
  discussionAgents: (organizationId: string, containerEntityId: string) =>
    [...queryKeys.messaging(organizationId), "discussion-agents", containerEntityId] as const,
  messagingProfiles: (organizationId: string) =>
    [...queryKeys.messaging(organizationId), "profiles"] as const,
  messagingProfile: (organizationId: string, conversationId: string, actorId: string) =>
    [...queryKeys.messagingProfiles(organizationId), conversationId, actorId] as const,
  conversationMessages: (organizationId: string, conversationId?: string) =>
    [
      ...queryKeys.messaging(organizationId),
      "messages",
      ...(conversationId ? [conversationId] : []),
    ] as const,
  conversationLinks: (organizationId: string, conversationId?: string) =>
    [
      ...queryKeys.messaging(organizationId),
      "links",
      ...(conversationId ? [conversationId] : []),
    ] as const,
  messages: (organizationId: string, conversationId: string, threadId?: string) =>
    [...queryKeys.conversationMessages(organizationId, conversationId), threadId ?? null] as const,
  discussionPreview: (organizationId: string, conversationId: string) =>
    [...queryKeys.conversationMessages(organizationId, conversationId), "preview"] as const,
  conversationReactions: (organizationId: string, conversationId?: string) =>
    [
      ...queryKeys.messaging(organizationId),
      "reactions",
      ...(conversationId ? [conversationId] : []),
    ] as const,
  messageReactions: (organizationId: string, conversationId: string, messageId: string) =>
    [...queryKeys.conversationReactions(organizationId, conversationId), messageId] as const,
};

export function isPresencePreferencesKey(queryKey: QueryKey) {
  return (
    queryKey.length === 4 &&
    queryKey[0] === "organizations" &&
    queryKey[2] === "presence" &&
    queryKey[3] === "preferences"
  );
}

/** A link's page title: the server reads a third-party page, which no realtime change touches. */
export function isLinkMetadataKey(queryKey: QueryKey) {
  return queryKey[0] === "organizations" && queryKey[2] === "link-metadata";
}

export function isHarnessKey(queryKey: QueryKey, userId: string) {
  return [
    queryKeys.allHarnessStatus(userId),
    queryKeys.allHarnessModels(userId),
    queryKeys.localAgentConfigurations(userId),
    queryKeys.allMcpConnections(userId),
    queryKeys.allMcpConnectionTests(userId),
    queryKeys.allHarnessSignIns(userId),
  ].some((prefix) => partialMatchKey(queryKey, prefix));
}

export function userKeyOrganization(queryKey: QueryKey, userId: string) {
  const user = queryKeys.user(userId);
  return partialMatchKey(queryKey, user) ? queryKey[user.length + 1] : undefined;
}
