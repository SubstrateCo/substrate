import type { RealtimeEvent } from "@substrate/contracts/realtime";

import type { Query, QueryKey } from "@tanstack/react-query";

import { queryKeys, type QueryScope } from "../keys";
import { agentWorkKeys } from "@/features/agent-work/keys";
import { meetingKeys } from "@/features/meetings/keys";
import type { SearchInput } from "@/features/messaging/api/context";
import { messagingKeys } from "@/features/messaging/keys";
import type { MessagingConversationTarget } from "@/features/messaging/types";

export type RealtimeChange = Extract<RealtimeEvent, { type: "change" }>;

export interface RealtimeTarget {
  queryKey: QueryKey;
  exact?: true;
  refetchType?: "none";
  predicate?: (query: Query) => boolean;
  history?: MessagingConversationTarget;
}

const includes = (part: string) => (query: Query) => query.queryKey.includes(part);

function searchTarget(
  scope: QueryScope,
  { refetch = false, messagesOnly = false } = {},
): RealtimeTarget {
  const target: RealtimeTarget = { queryKey: messagingKeys.searchAll(scope) };
  if (!refetch) target.refetchType = "none";
  if (messagesOnly)
    target.predicate = (query) => {
      // SAFETY: search keys end with their input.
      const input = query.queryKey.at(-1) as SearchInput | undefined;
      return (input?.kinds ?? [input?.kind ?? "all"]).some((kind) =>
        ["all", "message", "thread", "conversation"].includes(kind),
      );
    };
  return target;
}

const relatedMessages = (scope: QueryScope): RealtimeTarget => ({
  queryKey: queryKeys.workspace(scope),
  predicate: includes("related-messages"),
});

function messagingTargets(scope: QueryScope, event: RealtimeChange): RealtimeTarget[] {
  const all = messagingKeys.all(scope);
  const { conversationId, messageId, threadId } = event;
  if (event.scope === "read") return [{ queryKey: messagingKeys.unread(scope) }];
  // Conversation members get their own hint; the workspace sees membership in its lists.
  if (event.scope === "members") return [{ queryKey: [...all, "conversations"] }];
  // The person's own sections, and where their conversations sit, change only their list.
  if (event.scope === "sidebar") return [{ queryKey: [...all, "conversations"] }];
  // Only the conversation's agent-work read shows who works there; no message or list changed.
  if (event.scope === "agent-presence")
    return conversationId ? [{ queryKey: agentWorkKeys.conversation(scope, conversationId) }] : [];
  if (!conversationId)
    return [{ queryKey: all }, searchTarget(scope, { refetch: true }), relatedMessages(scope)];
  const histories = [...all, "messages", conversationId];
  const targets = [...all, "target", conversationId];
  if (event.scope === "reactions")
    return [
      { queryKey: histories },
      { queryKey: [...all, "thread-root", conversationId] },
      { queryKey: messageId ? [...all, "reactions", messageId] : [...all, "reactions"] },
      { queryKey: targets },
    ];
  // An edit, deletion or settlement of one message: the pages, previews and context that show it,
  // and a root's thread, whose replies a deletion takes with it. A settlement changes no unread
  // count, reaction list or search excerpt.
  if ((event.scope === "edits" || event.scope === "settles") && messageId && threadId !== undefined)
    return [
      { queryKey: histories },
      { queryKey: [...all, "thread-root", conversationId] },
      { queryKey: targets },
      { queryKey: [...all, "context", conversationId] },
      relatedMessages(scope),
      ...(event.scope === "settles"
        ? []
        : [
            { queryKey: messagingKeys.unread(scope) },
            { queryKey: [...all, "reactions", messageId] },
            searchTarget(scope, { messagesOnly: true }),
          ]),
    ];
  if (event.scope !== "messages" || threadId === undefined)
    return [{ queryKey: all }, searchTarget(scope, { refetch: true }), relatedMessages(scope)];
  const timeline: MessagingConversationTarget = { conversationId };
  const history: RealtimeTarget[] = [
    { queryKey: messagingKeys.messages(scope, conversationId), history: timeline },
  ];
  if (threadId)
    history.unshift(
      {
        queryKey: messagingKeys.messages(scope, conversationId, threadId),
        history: { conversationId, threadId },
      },
      { queryKey: messagingKeys.threadRoot(scope, conversationId, threadId) },
    );
  return [
    { queryKey: messagingKeys.unread(scope) },
    ...history,
    { queryKey: targets },
    relatedMessages(scope),
    searchTarget(scope, { messagesOnly: true }),
  ];
}

function taskTargets(scope: QueryScope, event: RealtimeChange): RealtimeTarget[] {
  const tasks = queryKeys.domain(scope, "tasks");
  const { projectId, taskIds } = event;
  const records: RealtimeTarget[] = projectId
    ? [
        { queryKey: [...tasks, "list"] },
        { queryKey: queryKeys.detail(scope, "tasks", projectId) },
        ...(taskIds ?? []).map((id) => ({ queryKey: queryKeys.detail(scope, "tasks", id) })),
      ]
    : [{ queryKey: tasks }];
  return [
    ...records,
    { queryKey: queryKeys.domain(scope, "crm") },
    { queryKey: [...messagingKeys.all(scope), "context"] },
    { queryKey: [...messagingKeys.all(scope), "conversations"] },
    searchTarget(scope),
  ];
}

function contextTargets(scope: QueryScope, event: RealtimeChange): RealtimeTarget[] {
  const all = messagingKeys.all(scope);
  const { conversationId, messageId } = event;
  if (conversationId && messageId)
    return [
      {
        queryKey: [...all, "context", conversationId],
        // SAFETY: context keys end with their page's message IDs.
        predicate: (query) => (query.queryKey.at(-1) as string[]).includes(messageId),
      },
      { queryKey: [...all, "target", conversationId] },
      searchTarget(scope),
    ];
  return [
    { queryKey: [...all, "context"] },
    { queryKey: [...all, "target"] },
    // A meeting's recorded interactions and its guests' contacts show in Calendar too.
    ...["crm", "contacts", "interactions", "calendar"].map((domain) => ({
      queryKey: queryKeys.domain(scope, domain),
    })),
    relatedMessages(scope),
    searchTarget(scope),
  ];
}

function agentWorkTargets(
  scope: QueryScope | undefined,
  event: RealtimeChange,
  agents: QueryKey,
): RealtimeTarget[] {
  // Agent work of another workspace changes only the account's attention.
  if (!scope || (event.workOrganizationId && event.workOrganizationId !== scope.organizationId))
    return [];
  const work = queryKeys.agentWork(scope);
  // A host's own change shows in turns and status, never in Needs you, routines or subscriptions;
  // `host-attention` and unscoped changes refresh those too.
  if (event.scope === "activity" || event.scope === "host")
    return agentWorkKeys.activityViews(scope).map((queryKey) => ({ queryKey }));
  // The agents list shows whether each agent's desktop is online.
  return event.scope === "devices"
    ? [{ queryKey: work }, { queryKey: agents }]
    : [{ queryKey: work }];
}

const quietMessagingScopes = new Set([
  "messages",
  "read",
  "reactions",
  "members",
  "settles",
  "sidebar",
  "agent-presence",
  "removed",
]);

/**
 * Whether a change can alter what needs the account, as the web's realtime policy decides it. A
 * new message or a read changes attention only through the notifications hint that its write
 * sends too; a turn's own progress never needs the owner.
 */
export function changesAttention(event: RealtimeChange): boolean {
  if (event.scope === "activity") return false;
  switch (event.domain) {
    case "attention":
    case "meetings":
    case "presence-preferences":
      return false;
    case "agent-work":
      return event.scope !== "host";
    case "messaging":
      return !quietMessagingScopes.has(event.scope ?? "");
    case "records":
      // A deal's owner, expected close and outcome decide whether it is overdue for its owner.
      return event.entityType === "deal";
    case "session":
    case "profile":
    case "agents":
    case "notification-preferences":
    case "organization":
    case "access":
    case "interfaces":
    case "tasks":
    case "context":
    case "notifications":
      return true;
  }
}

export function realtimeTargets(
  event: RealtimeChange,
  userId: string,
  organizationId: string | null,
): RealtimeTarget[] {
  const targets = domainTargets(event, userId, organizationId);
  if (!changesAttention(event)) return targets;
  // The Focus list reads the same sources as the count, such as unread mentions and routines.
  const elsewhere = event.workOrganizationId && event.workOrganizationId !== organizationId;
  const focus: RealtimeTarget[] =
    organizationId && !elsewhere
      ? [{ queryKey: queryKeys.attentionFocus({ userId, organizationId }) }]
      : [];
  return [...targets, { queryKey: queryKeys.attention(userId), exact: true }, ...focus];
}

function domainTargets(
  event: RealtimeChange,
  userId: string,
  organizationId: string | null,
): RealtimeTarget[] {
  const account = queryKeys.account(userId);
  const scope = organizationId ? { userId, organizationId } : undefined;
  switch (event.domain) {
    case "agents":
      return [{ queryKey: [...account, "agents"] }];
    case "agent-work":
      return agentWorkTargets(scope, event, [...account, "agents"]);
    case "attention":
      // This workspace's change moves its Focus list too; another workspace's, only the count.
      return [
        event.workOrganizationId === organizationId
          ? { queryKey: queryKeys.attention(userId) }
          : { queryKey: queryKeys.attention(userId), exact: true },
      ];
    case "notifications":
      return scope ? [{ queryKey: queryKeys.notifications(scope) }] : [];
    case "notification-preferences":
      return [{ queryKey: queryKeys.notificationPreferences(userId) }];
    case "organization":
      return [
        { queryKey: [...account, "organizations"] },
        { queryKey: [...account, "user-invitations"] },
        ...(scope ? [{ queryKey: queryKeys.apps(scope) }] : []),
      ];
    case "profile":
      return scope
        ? // Meetings show participants' and ring callers' names.
          ["messaging", "people", "tasks", "crm", "meetings"].map((domain) => ({
            queryKey: queryKeys.domain(scope, domain),
          }))
        : [];
    case "messaging":
      return scope ? messagingTargets(scope, event) : [];
    case "tasks":
      return scope ? taskTargets(scope, event) : [];
    case "context":
      return scope ? contextTargets(scope, event) : [];
    case "records":
      // Mobile record views still use domain keys; reconcile safely until they share record keys.
      return scope ? [{ queryKey: queryKeys.workspace(scope) }] : [];
    case "meetings":
      return scope ? meetingTargets(scope, event) : [];
    case "presence-preferences":
    case "session":
    case "access":
    case "interfaces":
      return [];
  }
}

/** A joined call session marks its snapshot read with `meetingParticipant`. */
const observedInCall = (query: Query) =>
  query.observers.some((observer) => !!observer.options.meta?.meetingParticipant);

/**
 * A hint without a conversation is about rings. A change inside a call is read again only by a
 * session in it; views outside the call show only whether there is one.
 */
function meetingTargets(scope: QueryScope, event: RealtimeChange): RealtimeTarget[] {
  if (!event.conversationId) return [{ queryKey: meetingKeys.rings(scope) }];
  const queryKey = meetingKeys.meeting(scope, event.conversationId);
  return event.scope === "call"
    ? [
        { queryKey, refetchType: "none" },
        { queryKey, predicate: observedInCall },
      ]
    : [{ queryKey }];
}
