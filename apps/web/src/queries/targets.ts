import type { RealtimeEvent } from "@substrate/contracts/realtime";

import type { Query, QueryClient, QueryKey } from "@tanstack/react-query";

import type { CachedShows } from "./cached-data";
import { calendarEventCache } from "./calendar/options";
import { companyRecordCache, contactRecordCache } from "./contacts/options";
import {
  messagePageCache,
  messageTargetCache,
  recordLabelsCache,
  relatedContextCache,
} from "./context/links";
import type { SearchInput } from "./context/search";
import { dealRecordCache } from "./crm/options";
import { queryKeys } from "./keys";
import { conversationListCache, messageHistoryCache } from "./messaging/options";
import { tableRowCache, tableRowsCache } from "./tables/options";

export interface QueryTarget {
  queryKey: QueryKey;
  exact?: boolean;
  refetchType?: "none";
  /** `reset` drops cached data, so mounted views load again; `remove` drops the queries. */
  mode?: "reset" | "remove";
  withLinks?: true;
  withMessage?: string;
  withReactionMessage?: string;
  inConversation?: string;
  /** Narrows `inConversation` to rows of this thread or its root. */
  inThread?: string;
  withId?: string;
  /** Row details whose cached parent is this table, including details not loaded yet. */
  inTable?: string;
  /**
   * Table rows pages and row details that can show one of these rows: a page in the default
   * order that lists one, any filtered or sorted page, and the details of these rows.
   */
  withRows?: string[];
  linksTo?: string[];
  discussesWork?: { projectId: string; taskIds?: string[] };
  searchesMessages?: true;
  /** Only meeting snapshots that a joined call session observes. */
  inCall?: true;
}

type Change = Extract<RealtimeEvent, { type: "change" }>;

export type RecordDomain = Extract<
  Change["domain"],
  "messaging" | "tasks" | "context" | "notifications"
>;

const cachedQueries = [
  messagePageCache,
  recordLabelsCache,
  relatedContextCache,
  conversationListCache,
  messageHistoryCache,
  messageTargetCache,
  tableRowsCache,
  tableRowCache,
  calendarEventCache,
  dealRecordCache,
  contactRecordCache,
  companyRecordCache,
];

/** Table rows and open rows whose record cells name one of `ids`, which show their titles. */
export function referencingRowTargets(organizationId: string, ids: string[]): QueryTarget[] {
  return [
    { queryKey: [...queryKeys.tables(organizationId), "rows"], linksTo: ids },
    { queryKey: [...queryKeys.tables(organizationId), "row"], linksTo: ids },
  ];
}

/** What a loaded query shows, as declared beside its options. Undeclared queries show nothing. */
function cachedShows(query: Query): CachedShows {
  return cachedQueries.find((cached) => cached.owns(query.queryKey))?.shows(query) ?? {};
}

/** Every matcher also matches a query that has not loaded: its first read may show the change. */
function loaded(query: Query) {
  return query.state.data !== undefined;
}

function showsLinks(query: Query) {
  return !loaded(query) || !!cachedShows(query).links?.length;
}

function entityIdMatcher(ids: readonly string[]): (id: string) => boolean {
  if (ids.length === 1) {
    const [only] = ids;
    return (id) => id === only;
  }
  const set = new Set(ids);
  return (id) => set.has(id);
}

function linksWork(query: Query, matchesId: (id: string) => boolean) {
  return !loaded(query) || !!cachedShows(query).links?.some(matchesId);
}

function showsConversation(query: Query, conversationId: string, threadId?: string) {
  return (
    !loaded(query) ||
    !!cachedShows(query).threads?.some(
      (thread) =>
        thread.conversationId === conversationId && (!threadId || thread.rootId === threadId),
    )
  );
}

function discussesWork(
  query: Query,
  projectId: string,
  matchesTask: ((id: string) => boolean) | undefined,
) {
  // A discussion's record is the work itself, or a record in the project.
  return (
    !loaded(query) ||
    !!cachedShows(query).subjects?.some((subject) =>
      matchesTask
        ? matchesTask(subject.entityId)
        : (subject.location ?? subject.entityId) === projectId,
    )
  );
}

const messageSearchKinds = new Set<SearchInput["kind"]>([
  "all",
  "message",
  "thread",
  "conversation",
]);

function searchesMessages(query: Query, prefixLength: number) {
  // SAFETY: searchesMessages targets only match search keys, which end with their input.
  const input = query.queryKey[prefixLength] as Pick<SearchInput, "kind" | "kinds"> | undefined;
  return (input?.kinds ?? [input?.kind ?? "all"]).some((kind) => messageSearchKinds.has(kind));
}

function showsReactionMessage(query: Query, messageId: string) {
  // A pending page can contain messages absent from its previous snapshot.
  if (!loaded(query) || query.state.fetchStatus !== "idle") return true;
  return !!cachedShows(query).messages?.includes(messageId);
}

/**
 * Whether a rows page or row detail can show a changed row. Only cells changed, so a page in the
 * default (ID) order keeps its rows; a filtered or sorted page may gain or lose one.
 */
function showsRows(query: Query, rowIds: readonly string[]) {
  if (!loaded(query)) return true;
  const detail = tableRowCache.read(query);
  if (detail) return rowIds.includes(detail.entityId);
  const page = tableRowsCache.read(query);
  if (!page) return true;
  // SAFETY: rows page keys end with their query input.
  const input = query.queryKey.at(-1) as { filters?: unknown[]; sort?: unknown } | undefined;
  if (input?.filters?.length || input?.sort) return true;
  return page.rows.some((row) => rowIds.includes(row.entityId));
}

/** A joined call session marks its snapshot observer with `meetingParticipant`. */
function observedInCall(query: Query) {
  return query.observers.some((observer) => !!observer.options.meta?.meetingParticipant);
}

export function queryTargetFilter(
  target: QueryTarget,
  predicate: (query: Query) => boolean = () => true,
) {
  const {
    mode: _mode,
    withLinks,
    withMessage,
    withReactionMessage,
    inConversation,
    inThread,
    withId,
    inTable,
    withRows,
    linksTo,
    discussesWork: work,
    searchesMessages: messagesOnly,
    inCall,
    ...filter
  } = target;
  const matchesLink = linksTo && entityIdMatcher(linksTo);
  const matchesTask = work?.taskIds && entityIdMatcher(work.taskIds);
  return {
    ...filter,
    predicate: (query: Query) =>
      predicate(query) &&
      (!withLinks || showsLinks(query)) &&
      (!withMessage || queryKeys.messagePageIds(query.queryKey).includes(withMessage)) &&
      (!withReactionMessage || showsReactionMessage(query, withReactionMessage)) &&
      (!inConversation || showsConversation(query, inConversation, inThread)) &&
      (!withId || query.queryKey.slice(filter.queryKey.length).includes(withId)) &&
      (!inTable || !loaded(query) || tableRowCache.read(query)?.tableEntityId === inTable) &&
      (!withRows || showsRows(query, withRows)) &&
      (!matchesLink || linksWork(query, matchesLink)) &&
      (!work || discussesWork(query, work.projectId, matchesTask)) &&
      (!messagesOnly || searchesMessages(query, filter.queryKey.length)) &&
      (!inCall || observedInCall(query)),
  };
}

export type ChangeDetail = Partial<
  Pick<Change, "messageId" | "threadId" | "projectId" | "taskIds">
>;

function historyTargets(
  organizationId: string,
  conversationId: string | undefined,
  scope: Change["scope"],
  { messageId, threadId }: ChangeDetail,
): QueryTarget[] {
  if (!conversationId || threadId === undefined || (scope !== "messages" && !messageId))
    return [{ queryKey: queryKeys.conversationMessages(organizationId, conversationId) }];
  const timeline = { queryKey: queryKeys.messages(organizationId, conversationId) };
  const preview = {
    queryKey: queryKeys.discussionPreview(organizationId, conversationId),
    withReactionMessage: threadId ?? undefined,
  };
  if (threadId === null)
    return scope !== "messages" && messageId
      ? [
          timeline,
          preview,
          { queryKey: queryKeys.messages(organizationId, conversationId, messageId) },
        ]
      : [timeline, preview];
  const thread = { queryKey: queryKeys.messages(organizationId, conversationId, threadId) };
  return scope === "messages" ? [thread, timeline, preview] : [thread, preview];
}

/**
 * An edit, deletion or settlement of one message: the pages and previews that show it, and for a
 * root its thread, whose replies a deletion takes with it. A settlement changes no unread count,
 * link or search excerpt.
 */
function changedMessageTargets(
  organizationId: string,
  conversationId: string | undefined,
  scope: Change["scope"],
  { messageId, threadId }: ChangeDetail,
): QueryTarget[] | undefined {
  if (scope !== "edits" && scope !== "settles") return undefined;
  if (!conversationId || !messageId || threadId === undefined) return undefined;
  const settled = scope === "settles";
  const rootId = threadId ?? messageId;
  return [
    {
      queryKey: queryKeys.discussionPreview(organizationId, conversationId),
      withReactionMessage: rootId,
    },
    {
      queryKey: queryKeys.conversationMessages(organizationId, conversationId),
      withReactionMessage: messageId,
    },
    ...(threadId ? [] : [{ queryKey: queryKeys.messages(organizationId, conversationId, rootId) }]),
    {
      queryKey: queryKeys.messageTargets(organizationId, conversationId),
      withReactionMessage: messageId,
    },
    {
      queryKey: queryKeys.related(organizationId),
      inConversation: conversationId,
      inThread: rootId,
    },
    // A root's context pages may show the replies it deleted.
    messagePagesTarget(organizationId, conversationId, threadId ? messageId : undefined),
    ...(settled
      ? []
      : [
          { queryKey: queryKeys.messageUnread(organizationId) },
          { queryKey: queryKeys.conversationLinks(organizationId, conversationId) },
          { queryKey: queryKeys.messageReactions(organizationId, conversationId, messageId) },
          ...searchTargets(organizationId),
        ]),
  ];
}

export function reactionTargets(
  organizationId: string,
  conversationId: string,
  { messageId, threadId }: ChangeDetail,
): QueryTarget[] {
  return [
    {
      queryKey: queryKeys.discussionPreview(organizationId, conversationId),
      withReactionMessage: messageId,
    },
    {
      queryKey:
        threadId === undefined
          ? queryKeys.conversationMessages(organizationId, conversationId)
          : queryKeys.messages(organizationId, conversationId, threadId ?? undefined),
      withReactionMessage: messageId,
    },
    {
      queryKey: messageId
        ? queryKeys.messageReactions(organizationId, conversationId, messageId)
        : queryKeys.conversationReactions(organizationId, conversationId),
    },
    {
      queryKey: queryKeys.messageTargets(organizationId, conversationId),
      withReactionMessage: messageId,
    },
  ];
}

function workTargets(
  organizationId: string,
  projectId: string,
  taskIds: string[] | undefined,
): QueryTarget[] {
  const shared: QueryTarget[] = [
    // CRM timelines list contact interactions, which no work change touches.
    { queryKey: [...queryKeys.crm(organizationId), "follow-ups"] },
    { queryKey: queryKeys.conversations(organizationId), discussesWork: { projectId, taskIds } },
    ...searchTargets(organizationId),
  ];
  if (!taskIds)
    return [
      { queryKey: queryKeys.projects(organizationId) },
      { queryKey: queryKeys.tasks(organizationId), withId: projectId },
      { queryKey: [...queryKeys.tasks(organizationId), "location"] },
      // A container change may reach any of its records' files; attachment keys name only the record.
      { queryKey: queryKeys.recordAttachments(organizationId) },
      { queryKey: queryKeys.related(organizationId, projectId) },
      { queryKey: queryKeys.activity(organizationId, projectId) },
      { queryKey: queryKeys.messagePages(organizationId), linksTo: [projectId] },
      { queryKey: queryKeys.recordLabels(organizationId), linksTo: [projectId] },
      ...referencingRowTargets(organizationId, [projectId]),
      { queryKey: queryKeys.notifications(organizationId) },
      ...shared,
    ];
  return [
    { queryKey: queryKeys.project(organizationId, projectId) },
    // Archived tasks are read apart from the project: its Archived tab and a task opened alone.
    { queryKey: queryKeys.projectArchivedTasks(organizationId, projectId) },
    ...taskIds.flatMap((taskId) => [
      { queryKey: queryKeys.projectTask(organizationId, projectId, taskId) },
      { queryKey: queryKeys.taskLocation(organizationId, taskId) },
      { queryKey: queryKeys.task(organizationId, taskId) },
      { queryKey: queryKeys.recordAttachments(organizationId, taskId) },
      { queryKey: queryKeys.activity(organizationId, taskId) },
    ]),
    { queryKey: queryKeys.messagePages(organizationId), linksTo: taskIds },
    { queryKey: queryKeys.recordLabels(organizationId), linksTo: taskIds },
    ...referencingRowTargets(organizationId, taskIds),
    { queryKey: queryKeys.notificationGroupLists(organizationId) },
    { queryKey: queryKeys.notificationEvents(organizationId) },
    ...shared,
  ];
}

function referencedWorkTargets(
  organizationId: string,
  { projectId, taskIds }: ChangeDetail,
): QueryTarget[] {
  if (!projectId || !taskIds)
    return [
      { queryKey: queryKeys.related(organizationId) },
      { queryKey: queryKeys.activity(organizationId) },
      ...searchTargets(organizationId),
    ];
  return [
    { queryKey: queryKeys.related(organizationId, projectId) },
    ...taskIds.flatMap((taskId) => [
      { queryKey: queryKeys.related(organizationId, taskId) },
      { queryKey: queryKeys.activity(organizationId, taskId) },
    ]),
    ...searchTargets(organizationId),
  ];
}

function messagePagesTarget(
  organizationId: string,
  conversationId: string | undefined,
  messageId: string | undefined,
): QueryTarget {
  const target: QueryTarget = { queryKey: queryKeys.messagePages(organizationId, conversationId) };
  if (conversationId && messageId) target.withMessage = messageId;
  return target;
}

export function searchTargets(organizationId: string): QueryTarget[] {
  return queryKeys.searches(organizationId).map((queryKey) => ({
    queryKey,
    refetchType: "none",
  }));
}

export function tableDataTargets(
  organizationId: string,
  tableId: string,
  /** Only these rows changed, and no row came or went. */
  rowIds?: string[],
): QueryTarget[] {
  const targets: QueryTarget[] = [
    { queryKey: [...queryKeys.tables(organizationId), "rows", { tableId }] },
    { queryKey: [...queryKeys.tables(organizationId), "row"], inTable: tableId },
  ];
  if (rowIds) for (const target of targets) target.withRows = rowIds;
  return targets;
}

export function invalidateTableViews(
  client: QueryClient,
  organizationId: string,
  tableId: string,
  changedRowIds: string[] = [],
) {
  const rowKeys = client
    .getQueryCache()
    .findAll(
      queryTargetFilter({
        queryKey: [...queryKeys.tables(organizationId), "row"],
        inTable: tableId,
      }),
    )
    .map((query) => query.queryKey);
  const pages = client
    .getQueryCache()
    .findAll({ queryKey: [...queryKeys.tables(organizationId), "rows", { tableId }] })
    .map((query) => tableRowsCache.read(query));
  const cachedLabels = client
    .getQueryCache()
    .findAll({ queryKey: queryKeys.recordLabels(organizationId) })
    .map((query) => recordLabelsCache.read(query));
  const ids = [
    ...new Set([
      tableId,
      ...changedRowIds,
      // SAFETY: row detail keys end with the row ID.
      ...rowKeys.map((key) => key[4] as string),
      ...pages.flatMap((page) => page?.rows.map((row) => row.entityId) ?? []),
      ...cachedLabels.flatMap(
        (labels) =>
          labels?.filter((label) => label.location === tableId).map((label) => label.id) ?? [],
      ),
    ]),
  ];
  const labels = client.getQueryCache().findAll({
    queryKey: queryKeys.recordLabels(organizationId),
    predicate: (query) => {
      const requested = query.queryKey[queryKeys.recordLabels(organizationId).length];
      return !Array.isArray(requested) || requested.some((id) => ids.includes(id));
    },
  });
  return invalidateTargets(client, [
    { queryKey: [...queryKeys.tables(organizationId), "list"] },
    { queryKey: [...queryKeys.tables(organizationId), "table", tableId] },
    ...tableDataTargets(organizationId, tableId),
    ...labels.map(({ queryKey }) => ({ queryKey, exact: true })),
    ...ids.flatMap((id) => [
      { queryKey: queryKeys.related(organizationId, id) },
      { queryKey: queryKeys.activity(organizationId, id) },
    ]),
    { queryKey: queryKeys.messagePages(organizationId), linksTo: ids },
    ...searchTargets(organizationId),
  ]);
}

/**
 * The follow states a change can alter: one thread's when it names the thread, none when it names
 * only its conversation, and every one when it names no conversation.
 */
function followTargets(
  organizationId: string,
  conversationId: string | undefined,
  threadId: string | null,
): QueryTarget[] {
  if (!conversationId) return [{ queryKey: queryKeys.threadFollowing(organizationId) }];
  if (!threadId) return [];
  return [{ queryKey: queryKeys.threadFollowing(organizationId, conversationId, threadId) }];
}

/**
 * The lists that show a conversation's membership: when the change names the conversation, the
 * Messages list, which reads only that conversation again, and its own members, sharing and
 * cleanup views; otherwise every conversation list.
 */
function membershipTargets(organizationId: string, conversationId?: string): QueryTarget[] {
  if (!conversationId) return [{ queryKey: queryKeys.conversations(organizationId) }];
  return [
    { queryKey: queryKeys.conversationList(organizationId), exact: true },
    { queryKey: queryKeys.conversationList(organizationId, conversationId) },
    { queryKey: queryKeys.conversationMembers(organizationId, conversationId) },
    { queryKey: queryKeys.managedConversations(organizationId) },
    { queryKey: queryKeys.conversationSharing(organizationId) },
    { queryKey: queryKeys.deleteImpact(organizationId, conversationId) },
    // An agent that joins or leaves changes how its mentions read in the conversation.
    { queryKey: queryKeys.messagePages(organizationId, conversationId) },
    // Search results show whether the reader joined a channel.
    ...searchTargets(organizationId),
  ];
}

/**
 * A deleted conversation: its own views drop their data, the Messages list and unread list drop its row
 * (each reads only that conversation), and views that show its messages elsewhere refresh: record
 * feeds that show it, activity, and the context pages of other conversations, whose channel and
 * thread chips name it.
 */
function removedTargets(organizationId: string, conversationId: string): QueryTarget[] {
  return [
    // Reset, not removed: an open view reads again and shows the conversation unavailable.
    ...[
      queryKeys.conversationMessages(organizationId, conversationId),
      queryKeys.conversationLinks(organizationId, conversationId),
      queryKeys.messagePages(organizationId, conversationId),
      queryKeys.messageTargets(organizationId, conversationId),
      queryKeys.conversationMembers(organizationId, conversationId),
      queryKeys.deleteImpact(organizationId, conversationId),
      queryKeys.conversationList(organizationId, conversationId),
    ].map((queryKey) => ({ queryKey, mode: "reset" as const })),
    { queryKey: queryKeys.conversationList(organizationId), exact: true },
    { queryKey: queryKeys.messageUnread(organizationId) },
    { queryKey: queryKeys.managedConversations(organizationId) },
    { queryKey: queryKeys.conversationSharing(organizationId) },
    { queryKey: queryKeys.related(organizationId), inConversation: conversationId },
    { queryKey: queryKeys.activity(organizationId) },
    { queryKey: queryKeys.messagePages(organizationId) },
    ...searchTargets(organizationId),
  ];
}

/** The message a change shows in previews. A new message changes only its thread's root. */
function previewedMessage(scope: Change["scope"], { messageId, threadId }: ChangeDetail) {
  if (scope !== "messages") return messageId;
  if (threadId === undefined) return undefined;
  return threadId ?? messageId;
}

export function domainTargets(
  domain: RecordDomain,
  organizationId: string,
  conversationId?: string,
  scope?: Change["scope"],
  detail: ChangeDetail = {},
): QueryTarget[] {
  switch (domain) {
    case "messaging":
      if (scope === "read")
        return [
          { queryKey: queryKeys.messageUnread(organizationId) },
          // A follow change names its thread. A read that names only its conversation changes
          // no follow state.
          ...followTargets(organizationId, conversationId, detail.threadId ?? null),
        ];
      // Conversation members get their own hint; the workspace sees membership in its lists.
      if (scope === "members") return membershipTargets(organizationId, conversationId);
      if (scope === "removed" && conversationId)
        return removedTargets(organizationId, conversationId);
      // Sections and placements show only in the person's list and sections.
      if (scope === "sidebar")
        return [
          { queryKey: queryKeys.conversationList(organizationId), exact: true },
          { queryKey: queryKeys.sidebarSections(organizationId) },
        ];
      if (scope === "reactions" && conversationId)
        return reactionTargets(organizationId, conversationId, detail);
      // No message, unread count or list changed. The messaging policy refreshes the reader's
      // agent-work read of the conversation, whose key this workspace-only list cannot name.
      if (scope === "agent-presence") return [];
      const changed = changedMessageTargets(organizationId, conversationId, scope, detail);
      if (changed) return changed;
      return [
        { queryKey: queryKeys.messageUnread(organizationId) },
        // Writing in a thread, or a mention in it, makes the person follow it. A new message
        // changes only its own thread's state; a new top-level message changes none.
        ...(scope !== "messages" || detail.threadId === undefined
          ? [{ queryKey: queryKeys.threadFollowing(organizationId) }]
          : followTargets(organizationId, conversationId, detail.threadId)),
        ...(scope !== "messages" ? [{ queryKey: queryKeys.conversations(organizationId) }] : []),
        ...historyTargets(organizationId, conversationId, scope, detail),
        { queryKey: queryKeys.conversationLinks(organizationId, conversationId) },
        ...(scope !== "messages"
          ? [
              {
                queryKey:
                  conversationId && detail.messageId
                    ? queryKeys.messageReactions(organizationId, conversationId, detail.messageId)
                    : queryKeys.conversationReactions(organizationId, conversationId),
              },
            ]
          : []),
        conversationId && (scope === "messages" || detail.messageId)
          ? { queryKey: queryKeys.related(organizationId), inConversation: conversationId }
          : { queryKey: queryKeys.related(organizationId) },
        ...(scope !== "messages"
          ? [messagePagesTarget(organizationId, conversationId, detail.messageId)]
          : []),
        {
          queryKey: queryKeys.messageTargets(organizationId, conversationId),
          // A new message changes only its thread's root, whose reply count it raises.
          withReactionMessage: previewedMessage(scope, detail),
        },
        ...searchTargets(organizationId).map((target) =>
          scope === "messages"
            ? { ...target, searchesMessages: true as const }
            : { queryKey: target.queryKey },
        ),
      ];
    case "tasks":
      if (detail.projectId) return workTargets(organizationId, detail.projectId, detail.taskIds);
      return [
        { queryKey: [...queryKeys.crm(organizationId), "follow-ups"] },
        { queryKey: queryKeys.tasks(organizationId) },
        { queryKey: queryKeys.recordAttachments(organizationId) },
        { queryKey: queryKeys.activity(organizationId) },
        { queryKey: queryKeys.related(organizationId) },
        { queryKey: queryKeys.messagePages(organizationId), withLinks: true },
        { queryKey: queryKeys.recordLabels(organizationId), withLinks: true },
        { queryKey: queryKeys.notifications(organizationId) },
        ...searchTargets(organizationId),
      ];
    case "context":
      if (conversationId && detail.messageId)
        return [
          messagePagesTarget(organizationId, conversationId, detail.messageId),
          { queryKey: queryKeys.messageTargets(organizationId, conversationId) },
          ...searchTargets(organizationId),
        ];
      if (detail.projectId) return referencedWorkTargets(organizationId, detail);
      return [
        { queryKey: queryKeys.calendar(organizationId) },
        { queryKey: queryKeys.contacts(organizationId) },
        { queryKey: queryKeys.contactInteractions(organizationId) },
        { queryKey: queryKeys.crm(organizationId) },
        { queryKey: queryKeys.activity(organizationId) },
        { queryKey: queryKeys.related(organizationId) },
        { queryKey: queryKeys.messagePages(organizationId) },
        { queryKey: queryKeys.messageTargets(organizationId) },
        ...searchTargets(organizationId),
      ];
    case "notifications":
      return [{ queryKey: queryKeys.notifications(organizationId) }];
  }
}

/**
 * Marks a query stale after the read it had in flight commits. That read's snapshot may predate
 * the change, and its success would otherwise erase the staleness. Skips the query when the
 * cache dropped it or `shouldMark` declines. Resolves whether it marked the query.
 */
export async function markStaleAfterInflight(
  client: QueryClient,
  query: Query,
  promise: Promise<unknown> | undefined,
  shouldMark: () => boolean = () => true,
) {
  await promise;
  if (client.getQueryCache().get(query.queryHash) !== query || !shouldMark()) return false;
  await client.invalidateQueries(
    { queryKey: query.queryKey, exact: true, refetchType: "none" },
    { cancelRefetch: false },
  );
  return true;
}

/** First loads in flight now, for an invalidation that runs later than its change settled. */
export function firstLoadsInFlight(client: QueryClient): ReadonlyMap<Query, Promise<unknown>> {
  const loads = new Map<Query, Promise<unknown>>();
  for (const query of client.getQueryCache().getAll())
    if (query.state.data === undefined && query.state.fetchStatus !== "idle" && query.promise)
      loads.set(query, query.promise);
  return loads;
}

const actions = ["stale", "refetch", "reset", "remove"] as const;
type TargetAction = (typeof actions)[number];

function targetAction(target: QueryTarget): TargetAction {
  return target.mode ?? (target.refetchType === "none" ? "stale" : "refetch");
}

/**
 * Applies a completed change to the queries that `targets` match. A query that several targets
 * match takes the strongest action: remove, reset, refetch, then stale-only (`refetchType: "none"`).
 *
 * A read in flight may have started before the change, so it never decides what a query shows:
 * - An active refetched query cancels that read, including a first load, and reads again. When the
 *   change settled earlier, `settledLoads` names the first loads in flight then; later ones stay.
 * - Every other match is marked stale now and again after that read commits.
 * - Reset and removed queries drop the read with their data; active reset queries read again.
 *
 * The promise settles when the new reads settle. It does not wait for reads it only marks stale.
 */
export function invalidateTargets(
  client: QueryClient,
  targets: QueryTarget[],
  settledLoads?: ReadonlyMap<Query, Promise<unknown>>,
): Promise<void> {
  const matched = new Map<Query, TargetAction>();
  for (const target of targets) {
    const action = targetAction(target);
    for (const query of client.getQueryCache().findAll(queryTargetFilter(target))) {
      const current = matched.get(query);
      if (!current || actions.indexOf(action) > actions.indexOf(current))
        matched.set(query, action);
    }
  }
  const withAction = (action: TargetAction) => (query: Query) => matched.get(query) === action;
  client.removeQueries({ predicate: withAction("remove") });
  const reset = client.resetQueries({ predicate: withAction("reset") });
  const refetched = new Set<Query>();
  for (const [query, action] of matched) {
    if (action !== "stale" && action !== "refetch") continue;
    if (action === "refetch" && query.isActive() && !query.isStatic()) {
      refetched.add(query);
      // TanStack restarts a read in flight only when the query has data; restart a first load too,
      // unless it started after the change settled and so already shows it.
      if (
        query.state.fetchStatus !== "idle" &&
        query.state.data === undefined &&
        (!settledLoads || settledLoads.get(query) === query.promise)
      )
        void query.cancel({ silent: true });
    } else if (query.state.fetchStatus !== "idle")
      void markStaleAfterInflight(client, query, query.promise).catch(() => {});
  }
  return Promise.all([
    reset,
    client.invalidateQueries({
      predicate: (query) => {
        const action = matched.get(query);
        return action === "stale" || (action === "refetch" && !refetched.has(query));
      },
      refetchType: "none",
    }),
    client.invalidateQueries({ predicate: (query) => refetched.has(query) }),
  ]).then(() => {});
}
