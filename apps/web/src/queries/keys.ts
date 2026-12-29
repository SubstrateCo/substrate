import type { NotificationFilter } from "@substrate/contracts/context/notification-groups";
import type { ListLibrary } from "@substrate/contracts/files/library";
import type { RecordArchiveView } from "@substrate/contracts/workspace";

import type { QueryKey } from "@tanstack/react-query";

import { deviceKeyScope } from "@/api/device/runtime";

const organization = (organizationId: string) => ["organizations", organizationId] as const;
const user = (userId: string) => ["users", userId] as const;
const userKey =
  <const Name extends string>(name: Name) =>
  (userId: string) =>
    [...user(userId), name] as const;
const workspaceKey =
  <const Parts extends string[]>(...parts: Parts) =>
  (organizationId: string) =>
    [...organization(organizationId), ...parts] as const;

// Omit the ID for invalidations that target every member of a family.
const workspaceItem =
  <const Parts extends string[]>(...parts: Parts) =>
  (organizationId: string, id?: string) =>
    [...organization(organizationId), ...parts, ...(id ? [id] : [])] as const;

export const queryKeys = {
  localDevice: userKey("local-device"),
  inboxZero: workspaceKey("inbox-zero"),
  tables: workspaceKey("tables"),
  interfaces: workspaceKey("interfaces"),
  meetings: workspaceKey("meetings"),
  conversationCalls: workspaceKey("meetings", "conversation-calls"),
  meeting: (organizationId: string, conversationId: string, threadId?: string) =>
    [
      ...queryKeys.meetings(organizationId),
      conversationId,
      ...(threadId ? ["thread", threadId] : []),
    ] as const,
  meetingRings: workspaceKey("meetings", "rings"),
  meetingRingInbox: workspaceKey("meetings", "rings", "inbox"),
  meetingRingList: (organizationId: string, conversationId: string, callId?: string) =>
    [
      ...queryKeys.meetingRings(organizationId),
      conversationId,
      ...(callId ? [callId] : []),
    ] as const,
  linkMetadata: (organizationId: string, href: string) =>
    [...queryKeys.organization(organizationId), "link-metadata", href.split("#", 1)[0]!] as const,
  presence: workspaceKey("presence"),
  presencePreferences: workspaceKey("presence", "preferences"),
  presenceSnapshot: workspaceKey("presence", "snapshot"),
  connections: workspaceKey("connections"),
  fileLibrary: workspaceKey("file-library"),
  fileLibraryList: (organizationId: string, input?: ListLibrary) =>
    [
      ...queryKeys.fileLibrary(organizationId),
      "list",
      ...(input !== undefined ? [input] : []),
    ] as const,
  fileLibraryRecord: (organizationId: string, recordId?: string) =>
    [
      ...queryKeys.fileLibrary(organizationId),
      "record",
      ...(recordId !== undefined ? [recordId] : []),
    ] as const,
  fileLibraryPreview: (organizationId: string, recordId?: string) =>
    [
      ...queryKeys.fileLibrary(organizationId),
      "preview",
      ...(recordId !== undefined ? [recordId] : []),
    ] as const,
  fileLibraryAccess: workspaceItem("file-library", "access"),
  attachmentTextPreview: (organizationId: string, href: string) =>
    [...organization(organizationId), "attachment-text-preview", href] as const,
  /** No hint covers it: other people's uploads change it. */
  fileStorage: workspaceKey("file-storage"),
  managedResources: workspaceKey("managed-resources"),
  recordSidebar: (organizationId: string, userId: string, entityType?: string) =>
    [
      ...organization(organizationId),
      "record-sidebar",
      userId,
      ...(entityType ? [entityType] : []),
    ] as const,
  featureFlags: workspaceItem("feature-flags"),
  organizationApps: workspaceItem("apps"),
  messageUnread: workspaceKey("messaging", "unread"),
  threadFollowing: (organizationId: string, conversationId?: string, threadId?: string) =>
    [
      ...queryKeys.messaging(organizationId),
      "thread-following",
      ...(conversationId && threadId ? [conversationId, threadId] : []),
    ] as const,
  desktopRelease: ["desktop", "release"] as const,
  desktopReleaseNotes: (current: string, previous: string | null) =>
    ["desktop", "release-notes", current, previous] as const,
  desktopSettings: ["desktop", "settings"] as const,
  desktopDictation: ["desktop", "dictation"] as const,
  desktopShortcuts: ["desktop", "shortcuts"] as const,
  sharingInvitations: ["sharing-invitations"] as const,
  session: ["auth", "session"] as const,
  user,
  incomingShare: (userId: string, draftId: string) =>
    [...queryKeys.user(userId), "incoming-share", draftId] as const,
  recentShareChannels: userKey("recent-share-channels"),
  attention: userKey("attention"),
  /** Under attention, so every change that refreshes the count refreshes the list. */
  attentionFocus: (userId: string, organizationId: string) =>
    [...queryKeys.attention(userId), "focus", organizationId] as const,
  mail: (userId: string, organizationId: string) =>
    [...queryKeys.user(userId), "mail", organizationId] as const,
  agents: userKey("agents"),
  agentDevices: (userId: string) => [...queryKeys.agents(userId), "devices"] as const,
  managedDevices: (platformOrigin: string, userId: string) =>
    ["managed-devices", platformOrigin, userId] as const,
  skillCatalog: (userId: string, query: string) =>
    [...queryKeys.agents(userId), "skill-catalog", query] as const,
  skillPackages: (userId: string, organizationId: string, agentId: string, harness: string) =>
    [
      ...queryKeys.localAgentConfiguration(userId, organizationId, agentId, harness),
      "packages",
    ] as const,
  skillSource: (userId: string, organizationId: string, agentId: string, source: string) =>
    [
      ...queryKeys.agents(userId),
      organizationId,
      agentId,
      "skill-source",
      source,
      ...deviceKeyScope(userId, organizationId, undefined, agentId),
    ] as const,
  /** What the consent page shows for one signed authorization request. */
  externalAssistantConsent: (oauthQuery: string) =>
    ["external-assistant-consent", oauthQuery] as const,
  /** Whether a signed connection request is one the provider accepts now. */
  externalAssistantRequest: (oauthQuery: string) =>
    ["external-assistant-request", oauthQuery] as const,
  notificationPreferences: userKey("notification-preferences"),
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
  pushState: userKey("push-state"),
  allHarnessModels: userKey("harness-models"),
  allHarnessQuotas: userKey("harness-quota"),
  harnessQuota: (userId: string, organizationId: string, harness: string, deviceId?: string) =>
    [
      ...queryKeys.allHarnessQuotas(userId),
      ...deviceKeyScope(userId, organizationId, deviceId),
      harness,
    ] as const,
  harnessModels: (
    userId: string,
    organizationId: string,
    harness: string,
    agentId?: string,
    deviceId?: string,
  ) =>
    [
      ...queryKeys.allHarnessModels(userId),
      ...deviceKeyScope(userId, organizationId, deviceId, agentId),
      harness,
      agentId ?? "",
    ] as const,
  allHarnessStatus: userKey("harness-status"),
  allHarnessSignIns: userKey("harness-sign-in"),
  harnessSignIn: (userId: string, organizationId: string, loginId: string, deviceId?: string) =>
    [
      ...queryKeys.allHarnessSignIns(userId),
      ...deviceKeyScope(userId, organizationId, deviceId),
      loginId,
    ] as const,
  allHarnessInstalls: userKey("harness-install"),
  harnessInstall: (userId: string, organizationId: string, jobId: string, deviceId?: string) =>
    [
      ...queryKeys.allHarnessInstalls(userId),
      ...deviceKeyScope(userId, organizationId, deviceId),
      jobId,
    ] as const,
  harnessStatus: (userId: string, organizationId: string, deviceId?: string) =>
    [
      ...queryKeys.allHarnessStatus(userId),
      ...deviceKeyScope(userId, organizationId, deviceId),
    ] as const,
  localAgentConfigurations: userKey("local-agent-configuration"),
  localAgentConfiguration: (
    userId: string,
    organizationId: string,
    agentId: string,
    harness: string,
    deviceId?: string,
  ) =>
    [
      ...queryKeys.localAgentConfigurations(userId),
      organizationId,
      agentId,
      harness,
      ...deviceKeyScope(userId, organizationId, deviceId, agentId),
    ] as const,
  allMcpConnections: userKey("mcp-connections"),
  managedMcpConnections: (userId: string, organizationId: string) =>
    [...queryKeys.user(userId), "managed-mcp-connections", organizationId] as const,
  mcpConnections: (userId: string, organizationId: string, deviceId?: string) =>
    [
      ...queryKeys.allMcpConnections(userId),
      ...deviceKeyScope(userId, organizationId, deviceId),
    ] as const,
  marketplaceConnections: (
    userId: string,
    organizationId: string,
    managedUpdatedAt: number,
    desktopUpdatedAt: number,
  ) =>
    [
      ...queryKeys.mcpConnections(userId, organizationId),
      "marketplace",
      managedUpdatedAt,
      desktopUpdatedAt,
    ] as const,
  mcpCatalogLogos: userKey("mcp-catalog-logos"),
  mcpFavicon: (userId: string, organizationId: string, id: string, revision: number) =>
    [...queryKeys.user(userId), "mcp-favicon", organizationId, id, revision] as const,
  allMcpConnectionTests: userKey("mcp-connection-test"),
  mcpConnectionTest: (
    userId: string,
    organizationId: string,
    connectionId: string,
    deviceId?: string,
  ) =>
    [
      ...queryKeys.allMcpConnectionTests(userId),
      ...deviceKeyScope(userId, organizationId, deviceId),
      connectionId,
    ] as const,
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
  agentWorkLocal: (userId: string, organizationId: string, deviceId?: string) =>
    [
      ...queryKeys.user(userId),
      "agent-work-local",
      ...deviceKeyScope(userId, organizationId, deviceId),
    ] as const,
  agentWorkHomed: (userId: string, organizationId: string, deviceId?: string) =>
    [...queryKeys.agentWorkLocal(userId, organizationId, deviceId), "homed"] as const,
  agentWorkUsage: (
    userId: string,
    organizationId: string,
    days: 1 | 7 | 30 | 90,
    deviceId?: string,
  ) => [...queryKeys.agentWorkLocal(userId, organizationId, deviceId), "usage", days] as const,
  agentWorkMemory: (userId: string, organizationId: string, agentId: string, deviceId?: string) =>
    [
      ...queryKeys.agentWorkLocal(
        userId,
        organizationId,
        deviceId ?? deviceKeyScope(userId, organizationId, undefined, agentId).at(-1),
      ),
      "memory",
      agentId,
    ] as const,
  agentWorkTurnEvents: (
    userId: string,
    organizationId: string,
    turnId: string,
    deviceId?: string,
    agentId?: string,
  ) =>
    [
      ...queryKeys.agentWorkLocal(userId, organizationId, deviceId),
      "turn",
      turnId,
      ...(agentId ? [agentId] : []),
    ] as const,
  /** Not under the turn's events: a run appears only when an attempt begins, not per event. */
  agentWorkTurnRuns: (
    userId: string,
    organizationId: string,
    turnId: string,
    deviceId?: string,
    agentId?: string,
  ) =>
    [
      ...queryKeys.agentWorkLocal(userId, organizationId, deviceId),
      "turn-runs",
      turnId,
      ...(agentId ? [agentId] : []),
    ] as const,
  context: workspaceKey("context"),
  messageTargets: workspaceItem("context", "target"),
  messageLocation: (organizationId: string, messageId: string) =>
    [...queryKeys.context(organizationId), "message-location", messageId] as const,
  recordLabels: (organizationId: string, ids?: readonly string[]) =>
    [...queryKeys.context(organizationId), "record-labels", ...(ids ? [ids] : [])] as const,
  related: workspaceItem("context", "related"),
  relationValues: (organizationId: string, entityId: string, userId?: string, objectKey?: string) =>
    [
      ...queryKeys.related(organizationId, entityId),
      "relation-values",
      ...(userId !== undefined && objectKey !== undefined ? [userId, objectKey] : []),
    ] as const,
  responsible: workspaceKey("context", "responsible"),
  recordDiscussion: workspaceItem("context", "discussion"),
  recordFollowing: (organizationId: string, entityId: string) =>
    [...queryKeys.recordDiscussion(organizationId, entityId), "following"] as const,
  activity: workspaceItem("context", "activity"),
  messagePages: workspaceItem("context", "message-pages"),
  messagePage: (organizationId: string, conversationId: string, messageIds: string[]) =>
    [...queryKeys.messagePages(organizationId, conversationId), messageIds] as const,
  messagePageIds: (queryKey: readonly unknown[]): unknown[] => {
    const ids = queryKey[queryKeys.messagePages("organization", "conversation").length];
    return Array.isArray(ids) ? ids : [];
  },
  notifications: workspaceKey("context", "notifications"),
  notificationUnread: workspaceKey("context", "notifications", "unread-status"),
  notificationGroupLists: workspaceKey("context", "notifications", "groups"),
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
  search: workspaceKey("context", "search"),
  searchPages: workspaceKey("context", "search-pages"),
  searches: (organizationId: string) =>
    [queryKeys.search(organizationId), queryKeys.searchPages(organizationId)] as const,
  organizations: ["organizations", "list"] as const,
  userInvitations: ["invitations", "user"] as const,
  organization,
  organizationDetail: workspaceKey("detail"),
  organizationSummary: workspaceKey("detail", "summary"),
  organizationPeople: workspaceKey("detail", "people"),
  /** Under the detail key, so organization and access hints refresh it with the workspace. */
  organizationBilling: workspaceKey("detail", "billing"),
  invitations: workspaceKey("invitations"),
  invitation: (invitationId: string) => ["invitations", invitationId] as const,
  tasks: workspaceKey("tasks"),
  taskInspector: (organizationId: string, projectEntityId: string, taskEntityId?: string) =>
    [
      ...queryKeys.tasks(organizationId),
      "inspector",
      projectEntityId,
      ...(taskEntityId ? [taskEntityId] : []),
    ] as const,
  contactRecords: workspaceKey("contact-records"),
  contactFollowUps: workspaceItem("contact-records", "follow-ups"),
  contacts: workspaceKey("contacts"),
  calendar: workspaceKey("calendar"),
  calendarSettings: workspaceKey("calendar", "settings"),
  calendarEvents: workspaceKey("calendar", "events"),
  calendarEvent: (organizationId: string, entityId: string) =>
    [...queryKeys.calendar(organizationId), "event", entityId] as const,
  projects: workspaceKey("tasks", "projects"),
  taskConfiguration: workspaceItem("tasks", "configuration"),
  archivedProjects: workspaceKey("tasks", "projects", "archived"),
  projectDetails: workspaceKey("tasks", "project"),
  projectRevocation: (organizationId: string, projectId: string, actorId: string) =>
    [...queryKeys.tasks(organizationId), "project-revocation", projectId, actorId] as const,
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
  recordAttachments: workspaceItem("attachments"),
  taskSourceAttachments: (organizationId: string, projectEntityId: string, taskEntityId: string) =>
    [
      ...queryKeys.recordAttachments(organizationId, taskEntityId),
      "source",
      projectEntityId,
    ] as const,
  messaging: workspaceKey("messaging"),
  conversations: workspaceKey("messaging", "conversations"),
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
  managedConversations: workspaceKey("messaging", "conversations", "managed"),
  conversationMembers: (organizationId: string, conversationId: string) =>
    [...queryKeys.conversations(organizationId), "members", conversationId] as const,
  /** Under the conversations, so every list refresh also refreshes the person's sections. */
  sidebarSections: workspaceKey("messaging", "conversations", "sidebar-sections"),
  conversationSharing: workspaceItem("messaging", "conversations", "sharing"),
  deleteImpact: (organizationId: string, conversationId: string) =>
    [...queryKeys.conversations(organizationId), "delete-impact", conversationId] as const,
  discussionAgents: (organizationId: string, containerEntityId: string) =>
    [...queryKeys.messaging(organizationId), "discussion-agents", containerEntityId] as const,
  messagingProfiles: workspaceKey("messaging", "profiles"),
  messagingProfile: (organizationId: string, conversationId: string, actorId: string) =>
    [...queryKeys.messagingProfiles(organizationId), conversationId, actorId] as const,
  conversationMessages: workspaceItem("messaging", "messages"),
  conversationLinks: workspaceItem("messaging", "links"),
  messages: (organizationId: string, conversationId: string, threadId?: string) =>
    [...queryKeys.conversationMessages(organizationId, conversationId), threadId ?? null] as const,
  discussionPreview: (organizationId: string, conversationId: string) =>
    [...queryKeys.conversationMessages(organizationId, conversationId), "preview"] as const,
  conversationReactions: workspaceItem("messaging", "reactions"),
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

const harnessFamilies: ReadonlySet<unknown> = new Set([
  queryKeys.allHarnessStatus("")[2],
  queryKeys.allHarnessModels("")[2],
  queryKeys.allHarnessQuotas("")[2],
  queryKeys.localAgentConfigurations("")[2],
  queryKeys.allMcpConnections("")[2],
  queryKeys.allMcpConnectionTests("")[2],
  queryKeys.allHarnessSignIns("")[2],
  queryKeys.allHarnessInstalls("")[2],
]);

function belongsToUser(key: QueryKey, userId: string) {
  return key[0] === "users" && key[1] === userId;
}

export function isHarnessKey(queryKey: QueryKey, userId: string) {
  return belongsToUser(queryKey, userId) && harnessFamilies.has(queryKey[2]);
}

export function userKeyOrganization(queryKey: QueryKey, userId: string) {
  const deviceScope = queryKey.findIndex(
    (part, index) =>
      part === "device" &&
      queryKey[index + 1] === deviceKeyScope(userId, "")[1] &&
      queryKey[index + 2] === userId,
  );
  if (deviceScope >= 0)
    return queryKey[deviceScope + 2] === userId ? queryKey[deviceScope + 3] : undefined;
  if (!belongsToUser(queryKey, userId)) return undefined;
  if (queryKey[2] === "attention" && queryKey[3] === "focus") return queryKey[4];
  return queryKey[3];
}
