import type { RealtimeEvent } from "@substrate/contracts/realtime";

import {
  hashKey,
  matchQuery,
  notifyManager,
  type Query,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";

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
import { inboxZeroCache } from "./inbox-zero";
import { queryKeys } from "./keys";
import { conversationListCache, messageHistoryCache } from "./messaging/options";
import { relationValuesCache } from "./objects/relation-values";
import type { LookupDependency, LookupTarget } from "./tables/dependencies";
import { tableRowCache, tableRowsCache } from "./tables/options";

export interface QueryTarget {
  queryKey: QueryKey;
  exact?: boolean;
  refetchType?: "none";
  /** `reset` drops cached data, so mounted views load again; `remove` drops the queries. */
  mode?: "reset" | "remove";
  withLinks?: true;
  withMessage?: string;
  withLabel?: string;
  withReactionMessage?: string;
  inConversation?: string;
  /** Narrows `inConversation` to rows of this thread or its root. */
  inThread?: string;
  /** Only Inbox Zero queries that include this conversation as an enabled channel source. */
  inInboxChannel?: string;
  withId?: string;
  /** Skip one subfamily directly under the target prefix. */
  exceptChild?: string;
  /** The record ID immediately after a related-context or activity prefix. */
  recordIds?: ReadonlySet<unknown>;
  inTable?: string;
  withRows?: string[];
  lookupTarget?: LookupTarget;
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
  relationValuesCache,
  relatedContextCache,
  conversationListCache,
  messageHistoryCache,
  messageTargetCache,
  calendarEventCache,
  contactRecordCache,
  companyRecordCache,
  tableRowsCache,
  tableRowCache,
];

function referencingRowTargets(organizationId: string, ids: string[]): QueryTarget[] {
  return [
    { queryKey: [...queryKeys.tables(organizationId), "rows"], linksTo: ids },
    { queryKey: [...queryKeys.tables(organizationId), "row"], linksTo: ids },
  ];
}

const cachedShowsMemo = new WeakMap<object, CachedShows>();

/** What a loaded query shows, as declared beside its options. Undeclared queries show nothing. */
function cachedShows(query: Query): CachedShows {
  const data = query.state.data;
  // SAFETY: Object(data) === data holds only for non-null objects and functions.
  const key = Object(data) === data ? (data as object) : undefined;
  const cached = key && cachedShowsMemo.get(key);
  if (cached) return cached;
  const shows = cachedQueries.find((entry) => entry.owns(query.queryKey))?.shows(query) ?? {};
  if (key) cachedShowsMemo.set(key, shows);
  return shows;
}

function entityIdMatcher(ids: readonly string[]): (id: string) => boolean {
  if (ids.length === 1) {
    const [only] = ids;
    return (id) => id === only;
  }
  const set = new Set(ids);
  return (id) => set.has(id);
}

function lookupMatcher({ tableId, entityType, recordIds }: LookupTarget) {
  const matchesRecord = recordIds && entityIdMatcher(recordIds);
  return (dependency: LookupDependency) =>
    (!tableId || dependency.tableId === tableId) &&
    (!entityType || dependency.entityTypes.includes(entityType)) &&
    (!matchesRecord || dependency.recordIds.some(matchesRecord));
}

function showsConversation(query: Query, conversationId: string, threadId?: string) {
  return !!cachedShows(query).threads?.some(
    (thread) =>
      thread.conversationId === conversationId && (!threadId || thread.rootId === threadId),
  );
}

function discussesWork(
  query: Query,
  projectId: string,
  matchesTask: ((id: string) => boolean) | undefined,
) {
  return !!cachedShows(query).subjects?.some((subject) =>
    matchesTask
      ? matchesTask(subject.entityId)
      : (subject.location ?? subject.entityId) === projectId,
  );
}

const messageSearchKinds = new Set<SearchInput["kind"]>([
  "all",
  "message",
  "thread",
  "conversation",
]);

export function searchMatchesKind(
  queryKey: QueryKey,
  prefixLength: number,
  matches: (kind: SearchInput["kind"]) => boolean,
) {
  // SAFETY: both search key families end with their search input.
  const input = queryKey[prefixLength] as Pick<SearchInput, "kind" | "kinds"> | undefined;
  return (input?.kinds ?? [input?.kind ?? "all"]).some(matches);
}

function searchesMessages(query: Query, prefixLength: number) {
  return searchMatchesKind(query.queryKey, prefixLength, (kind) => messageSearchKinds.has(kind));
}

function showsReactionMessage(query: Query, messageId: string) {
  if (query.state.fetchStatus !== "idle") return true;
  return !!cachedShows(query).messages?.includes(messageId);
}

/** A joined call session marks its snapshot observer with `meetingParticipant`. */
function observedInCall(query: Query) {
  return query.observers.some((observer) => !!observer.options.meta?.meetingParticipant);
}

function showsInboxChannel(query: Query, conversationId: string) {
  const data = inboxZeroCache.read(query);
  if (!data || !Array.isArray(data.pages)) return true;
  const page = data.pages[0];
  if (!page) return true;
  return page.config.sources.some(
    (source) =>
      source.kind === "channel" && source.enabled && source.conversationId === conversationId,
  );
}

function showsRows(query: Query, matchesRow: (id: string) => boolean) {
  const detail = tableRowCache.read(query);
  if (detail) return matchesRow(detail.entityId);
  const page = tableRowsCache.read(query);
  if (!page) return true;
  // SAFETY: rows page keys end with their query input.
  const input = query.queryKey.at(-1) as { filters?: unknown[]; sort?: unknown } | undefined;
  if (input?.filters?.length || input?.sort) return true;
  return page.rows.some((row) => matchesRow(row.entityId));
}

export function queryTargetFilter(
  target: QueryTarget,
  predicate: (query: Query) => boolean = () => true,
) {
  const {
    mode: _mode,
    withLinks,
    withMessage,
    withLabel,
    withReactionMessage,
    inConversation,
    inThread,
    inInboxChannel,
    withId,
    exceptChild,
    recordIds,
    inTable,
    withRows,
    lookupTarget,
    linksTo,
    discussesWork: work,
    searchesMessages: messagesOnly,
    inCall,
    ...filter
  } = target;
  const matchesLink = linksTo && entityIdMatcher(linksTo);
  const matchesRow = withRows && entityIdMatcher(withRows);
  const matchesLookup = lookupTarget && lookupMatcher(lookupTarget);
  const matchesTask = work?.taskIds && entityIdMatcher(work.taskIds);
  const prefixLength = filter.queryKey.length;
  return {
    ...filter,
    predicate: (query: Query) => {
      const key = query.queryKey;
      if (!predicate(query)) return false;
      if (withMessage && !queryKeys.messagePageIds(key).includes(withMessage)) return false;
      if (withLabel && !matchesLabelBatch(key, prefixLength, withLabel)) return false;
      if (withId && !key.includes(withId, prefixLength)) return false;
      if (exceptChild && key[prefixLength] === exceptChild) return false;
      if (recordIds && !recordIds.has(key[prefixLength])) return false;
      if (messagesOnly && !searchesMessages(query, prefixLength)) return false;
      if (inCall && !observedInCall(query)) return false;

      // The first read may show the change. Only narrow by content once data has loaded.
      if (query.state.data === undefined) return true;
      if (withLinks && !cachedShows(query).links?.length) return false;
      if (withReactionMessage && !showsReactionMessage(query, withReactionMessage)) return false;
      if (inConversation && !showsConversation(query, inConversation, inThread)) return false;
      if (inInboxChannel && !showsInboxChannel(query, inInboxChannel)) return false;
      if (inTable && tableRowCache.read(query)?.tableEntityId !== inTable) return false;
      if (matchesRow && !showsRows(query, matchesRow)) return false;
      if (matchesLookup && !cachedShows(query).lookups?.some(matchesLookup)) return false;
      if (matchesLink && !cachedShows(query).links?.some(matchesLink)) return false;
      return !work || discussesWork(query, work.projectId, matchesTask);
    },
  };
}

function matchesLabelBatch(key: QueryKey, index: number, id: string) {
  const ids = key[index];
  return !Array.isArray(ids) || ids.includes(id);
}

export type ChangeDetail = Partial<
  Pick<Change, "messageId" | "threadId" | "projectId" | "taskIds" | "taskAspects">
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
 * root its thread, whose replies a deletion takes with it. A settlement also changes unread
 * counts, but no link or search excerpt.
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
    messagePagesTarget(organizationId, conversationId, threadId ? messageId : undefined),
    { queryKey: queryKeys.messageUnread(organizationId) },
    ...(settled
      ? []
      : [
          { queryKey: queryKeys.conversationLinks(organizationId, conversationId) },
          { queryKey: queryKeys.messageReactions(organizationId, conversationId, messageId) },
          ...searchTargets(organizationId),
        ]),
  ];
}

/** Keep both patch candidates and ordinary invalidations in their original order. */
export function partitionTargets<T extends QueryTarget>(
  targets: T[],
  matches: (target: T) => boolean,
) {
  const selected: T[] = [];
  const remaining: T[] = [];
  for (const target of targets) {
    if (matches(target)) selected.push(target);
    else remaining.push(target);
  }
  return { selected, remaining };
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
  taskAspects: ChangeDetail["taskAspects"],
): QueryTarget[] {
  const statusOnly = taskAspects?.length === 1;
  const shared: QueryTarget[] = [
    { queryKey: queryKeys.inboxZero(organizationId) },
    {
      queryKey: queryKeys.related(organizationId),
      withId: "relation-values",
      linksTo: taskIds ?? [projectId],
    },
    { queryKey: queryKeys.contactFollowUps(organizationId) },
    { queryKey: queryKeys.conversations(organizationId), discussesWork: { projectId, taskIds } },
    ...searchTargets(organizationId),
  ];
  if (!taskIds)
    return [
      { queryKey: queryKeys.projects(organizationId) },
      { queryKey: queryKeys.tasks(organizationId), withId: projectId },
      { queryKey: [...queryKeys.tasks(organizationId), "location"] },
      { queryKey: queryKeys.recordAttachments(organizationId) },
      { queryKey: queryKeys.related(organizationId, projectId) },
      { queryKey: queryKeys.activity(organizationId, projectId) },
      ...recordReferenceTargets(organizationId, [projectId]),
      { queryKey: queryKeys.notifications(organizationId) },
      ...shared,
    ];
  return [
    { queryKey: queryKeys.project(organizationId, projectId) },
    // A changed task can be a parent, child, or link endpoint in another open inspector.
    { queryKey: queryKeys.taskInspector(organizationId, projectId) },
    ...(!statusOnly
      ? [{ queryKey: queryKeys.projectArchivedTasks(organizationId, projectId) }]
      : []),
    ...taskIds.flatMap((taskId) => [
      { queryKey: queryKeys.projectTask(organizationId, projectId, taskId) },
      ...(!statusOnly
        ? [
            { queryKey: queryKeys.relationValues(organizationId, taskId) },
            { queryKey: queryKeys.taskLocation(organizationId, taskId) },
            { queryKey: queryKeys.task(organizationId, taskId) },
            { queryKey: queryKeys.recordAttachments(organizationId, taskId) },
          ]
        : []),
      { queryKey: queryKeys.activity(organizationId, taskId) },
    ]),
    ...recordReferenceTargets(organizationId, taskIds),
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

export function recordReferenceTargets(organizationId: string, linksTo: string[]): QueryTarget[] {
  if (!linksTo.length) return [];
  return [
    { queryKey: queryKeys.messagePages(organizationId), linksTo },
    { queryKey: queryKeys.recordLabels(organizationId), linksTo },
    ...referencingRowTargets(organizationId, linksTo),
  ];
}

export function labelTargets(organizationId: string, recordId?: string): QueryTarget[] {
  return [
    ...(recordId ? [] : [{ queryKey: queryKeys.labels(organizationId) }]),
    { queryKey: queryKeys.tasks(organizationId) },
    { queryKey: queryKeys.fileLibraryList(organizationId) },
    { queryKey: queryKeys.fileLibraryRecord(organizationId, recordId) },
    ...searchTargets(organizationId),
  ];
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
  rowIds?: string[],
): QueryTarget[] {
  const targets: QueryTarget[] = [
    { queryKey: [...queryKeys.tables(organizationId), "rows", { tableId }] },
    { queryKey: [...queryKeys.tables(organizationId), "row"], inTable: tableId },
  ];
  if (rowIds) for (const target of targets) target.withRows = rowIds;
  return targets;
}

export function tableLookupTargets(
  organizationId: string,
  lookupTarget: LookupTarget = {},
): QueryTarget[] {
  return [
    { queryKey: [...queryKeys.tables(organizationId), "rows"], lookupTarget },
    { queryKey: [...queryKeys.tables(organizationId), "row"], lookupTarget },
  ];
}

export function invalidateTableViews(
  client: QueryClient,
  organizationId: string,
  tableId: string,
  changedRowIds: string[] = [],
) {
  const cache = client.getQueryCache();
  const tables = queryKeys.tables(organizationId);
  const recordIds = new Set([tableId, ...changedRowIds]);
  const details = queryTargetFilter({ queryKey: [...tables, "row"], inTable: tableId });
  for (const { queryKey } of cache.findAll(details)) {
    // SAFETY: row detail keys end with the row ID, including during their first load.
    const id = queryKey[details.queryKey.length] as string | undefined;
    if (id) recordIds.add(id);
  }
  for (const page of cache.findAll({ queryKey: [...tables, "rows", { tableId }] }))
    for (const row of tableRowsCache.read(page)?.rows ?? []) recordIds.add(row.entityId);
  const prefix = queryKeys.recordLabels(organizationId);
  const cached = cache.findAll({ queryKey: prefix });
  for (const query of cached)
    for (const label of recordLabelsCache.read(query) ?? [])
      if (label.location === tableId) recordIds.add(label.id);
  const labels = cached.filter(({ queryKey }) => {
    const requested = queryKey[prefix.length];
    return !Array.isArray(requested) || requested.some((id) => recordIds.has(id));
  });
  return invalidateTargets(client, [
    { queryKey: [...tables, "list"] },
    { queryKey: [...tables, "table", tableId] },
    ...tableDataTargets(organizationId, tableId),
    ...tableLookupTargets(organizationId, { tableId }),
    ...labels.map(({ queryKey }) => ({ queryKey, exact: true })),
    { queryKey: queryKeys.related(organizationId), recordIds },
    { queryKey: queryKeys.activity(organizationId), recordIds },
    { queryKey: queryKeys.messagePages(organizationId), linksTo: [...recordIds] },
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
  if (!conversationId)
    return [
      { queryKey: queryKeys.inboxZero(organizationId) },
      { queryKey: queryKeys.conversations(organizationId) },
      ...searchTargets(organizationId),
    ];
  return [
    { queryKey: queryKeys.inboxZero(organizationId), inInboxChannel: conversationId },
    { queryKey: queryKeys.conversationList(organizationId), exact: true },
    { queryKey: queryKeys.conversationList(organizationId, conversationId) },
    { queryKey: queryKeys.conversationMembers(organizationId, conversationId) },
    { queryKey: queryKeys.managedConversations(organizationId) },
    { queryKey: queryKeys.conversationSharing(organizationId) },
    { queryKey: queryKeys.deleteImpact(organizationId, conversationId) },
    { queryKey: queryKeys.messagePages(organizationId, conversationId) },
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
    { queryKey: queryKeys.inboxZero(organizationId), inInboxChannel: conversationId },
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
          ...followTargets(organizationId, conversationId, detail.threadId ?? null),
        ];
      if (scope === "members") return membershipTargets(organizationId, conversationId);
      if (scope === "removed" && conversationId)
        return removedTargets(organizationId, conversationId);
      if (scope === "sidebar")
        return [
          { queryKey: queryKeys.conversationList(organizationId), exact: true },
          { queryKey: queryKeys.sidebarSections(organizationId) },
        ];
      if (scope === "reactions" && conversationId)
        return reactionTargets(organizationId, conversationId, detail);
      if (scope === "agent-presence") return [];
      const inbox: QueryTarget[] = [];
      if (scope !== "reactions" && !detail.threadId) {
        const target: QueryTarget = { queryKey: queryKeys.inboxZero(organizationId) };
        if (conversationId) target.inInboxChannel = conversationId;
        inbox.push(target);
      }
      const changed = changedMessageTargets(organizationId, conversationId, scope, detail);
      if (changed) return [...inbox, ...changed];
      return [
        ...inbox,
        { queryKey: queryKeys.messageUnread(organizationId) },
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
          withReactionMessage: previewedMessage(scope, detail),
        },
        ...searchTargets(organizationId).map((target) =>
          scope === "messages"
            ? { ...target, searchesMessages: true as const }
            : { queryKey: target.queryKey },
        ),
      ];
    case "tasks":
      if (detail.projectId)
        return workTargets(organizationId, detail.projectId, detail.taskIds, detail.taskAspects);
      return [
        { queryKey: queryKeys.inboxZero(organizationId) },
        { queryKey: queryKeys.contactFollowUps(organizationId) },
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
        { queryKey: queryKeys.contactRecords(organizationId) },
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
  query.invalidate();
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

const actionRank = { stale: 0, refetch: 1, reset: 2, remove: 3 } as const;
export type TargetAction = keyof typeof actionRank;

export function compileTargets<T extends QueryTarget>(
  targets: T[],
  filterFor: (target: T) => ReturnType<typeof queryTargetFilter> = queryTargetFilter,
) {
  return targets
    .map((target) => {
      const action: TargetAction =
        target.mode ?? (target.refetchType === "none" ? "stale" : "refetch");
      const filter = filterFor(target);
      const hash = target.exact ? hashKey(target.queryKey) : undefined;
      const matches = (query: Query) =>
        hash !== undefined && !query.options.queryKeyHashFn
          ? query.queryHash === hash && filter.predicate(query)
          : matchQuery(filter, query);
      return { action, matches };
    })
    .sort((a, b) => actionRank[b.action] - actionRank[a.action]);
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
  if (!targets.length) return Promise.resolve();
  const filters = compileTargets(targets);
  const matched = {
    remove: new Set<Query>(),
    reset: new Set<Query>(),
    refetch: new Set<Query>(),
    stale: new Set<Query>(),
  };
  for (const query of client.getQueryCache().getAll()) {
    const match = filters.find((entry) => entry.matches(query));
    if (match) matched[match.action].add(query);
  }
  if (matched.remove.size)
    client.removeQueries({ predicate: (query) => matched.remove.has(query) });
  const pending = [];
  if (matched.reset.size)
    pending.push(client.resetQueries({ predicate: (query) => matched.reset.has(query) }));
  for (const query of matched.refetch) {
    if (!query.isActive() || query.isStatic()) {
      matched.refetch.delete(query);
      matched.stale.add(query);
    } else if (
      query.state.fetchStatus !== "idle" &&
      query.state.data === undefined &&
      (!settledLoads || settledLoads.get(query) === query.promise)
    )
      void query.cancel({ silent: true });
  }
  for (const query of matched.stale) {
    if (query.state.fetchStatus !== "idle")
      void markStaleAfterInflight(client, query, query.promise).catch(() => {});
  }
  if (matched.stale.size)
    notifyManager.batch(() => {
      const cache = client.getQueryCache();
      for (const query of matched.stale)
        if (cache.get(query.queryHash) === query) query.invalidate();
    });
  if (matched.refetch.size)
    pending.push(client.invalidateQueries({ predicate: (query) => matched.refetch.has(query) }));
  return Promise.all(pending).then(() => {});
}
