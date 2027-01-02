import type { AgentAvatarCode } from "@substrate/contracts/agents";
import type { ContextSearchBatchKind, ContextSearchKind } from "@substrate/contracts/context/input";
import type { ExternalProvider } from "@substrate/contracts/external-assistants";
import type { ChannelMembership, ConversationKind } from "@substrate/contracts/messaging/input";
import type { TaskStatus } from "@substrate/contracts/tasks";

import { joinActorAccount, joinedActorName, memberPicture } from "../../core/actors/joined-profile";
import { actors } from "../../core/actors/schema";
import { harnessAgent, userAgents } from "../../core/actors/user-agents.schema";
import { user } from "../../core/authentication/schema";
import { entities } from "../../core/entities/schema";
import { member } from "../../core/organizations/schema";
import { pageSize, type RepositoryContext } from "../../core/repository-context";
import { searchDocument } from "../../core/search/indexing";
import { containsText, matchesWords, matchRank, wordPrefixQuery } from "../../core/search/matching";
import type { SessionIdentity } from "../../core/session/identity";
import { AccessDeniedError } from "../../errors";
import {
  approvedParticipant,
  liveAgentMember,
  mentionablePerson,
  publicChannel,
  visibleConversations,
} from "../messaging/access";
import { activeChannel, conversationName } from "../messaging/channel-record";
import { conversationDisplayName } from "../messaging/display-name";
import {
  messagingConversations,
  messagingMessages,
  messagingParticipants,
} from "../messaging/schema";
import { messageExcerpts } from "./message-references/message-excerpt";
import {
  bodyMessagingReferences,
  type MessagingReference,
} from "./message-references/messaging-references";
import { relatedIds, requireRelatedAnchor } from "./records/related";
import { searchableTypes, searchRecords, type RecordSearchInput } from "./records/search";
import { messageEntityReferences } from "./schema";
import {
  and,
  asc,
  desc,
  eq,
  exists,
  gt,
  inArray,
  isNotNull,
  isNull,
  ne,
  or,
  sql,
  type SQL,
  type SQLWrapper,
} from "drizzle-orm";
import { alias, type PgSelectQueryBuilder } from "drizzle-orm/pg-core";

interface SearchResult {
  id: string;
  kind: Exclude<ContextSearchKind, "all">;
  title: string;
  image?: string | null;
  /** The container of a child record, such as a task's project, and its title. */
  location?: string;
  locationTitle?: string;
  archived?: boolean;
  status?: TaskStatus;
  conversationId?: string;
  threadId?: string | null;
  conversationName?: string;
  conversationKind?: ConversationKind;
  excerpt?: string;
  authorName?: string;
  createdAt?: Date;
  agentId?: string;
  ownerName?: string;
  avatar?: AgentAvatarCode;
  /** Set on an agent result: the external assistant's provider, or null for an internal agent. */
  provider?: ExternalProvider | null;
  private?: boolean;
  membership?: ChannelMembership;
  memberCount?: number;
}

function messageResultColumns() {
  return {
    id: messagingMessages.id,
    title: messagingMessages.body,
    conversationId: messagingMessages.conversationId,
    conversationKind: messagingConversations.kind,
    private: messagingConversations.private,
    authorName: joinedActorName(),
    createdAt: messagingMessages.createdAt,
  };
}

function joinMessageConversationAndAuthor<T extends PgSelectQueryBuilder>(query: T) {
  return joinActorAccount(
    query
      .innerJoin(
        messagingConversations,
        eq(messagingConversations.id, messagingMessages.conversationId),
      )
      .innerJoin(actors, eq(actors.entityId, messagingMessages.authorActorEntityId)),
  );
}

async function threadSuggestions(
  ctx: RepositoryContext,
  conversationId: string,
  filter: SQL | undefined,
  query: string,
  limit: number,
  signal?: AbortSignal,
) {
  const {
    db,
    scope: { actorEntityId },
  } = ctx;
  const root = messagingMessages;
  const reply = alias(messagingMessages, "reply");
  const liveReply = and(
    eq(reply.conversationId, root.conversationId),
    eq(reply.threadId, root.id),
    isNull(reply.deletedAt),
  );
  // The latest live reply establishes both thread eligibility and activity.
  const latest = db
    .select({ at: reply.createdAt })
    .from(reply)
    .where(liveReply)
    .orderBy(desc(reply.createdAt))
    .limit(1)
    .as("latest");
  const page = (where: SQL | undefined, order: SQL[], size: number) =>
    db
      .select({
        id: root.id,
        title: root.body,
        conversationId: root.conversationId,
        conversationName: sql<string>`${conversationName()}`,
      })
      .from(root)
      .innerJoin(messagingConversations, eq(messagingConversations.id, root.conversationId))
      .innerJoinLateral(latest, sql`true`)
      .where(and(filter, where))
      .orderBy(...order, desc(latest.at), asc(root.id))
      .limit(size);
  const local = eq(root.conversationId, conversationId);
  const participated = exists(
    db
      .select({ id: reply.id })
      .from(reply)
      .where(and(liveReply, eq(reply.authorActorEntityId, actorEntityId))),
  );
  const affinity = sql`case
    when ${local} then 0
    when ${root.authorActorEntityId} = ${actorEntityId} or ${participated} then 1
    when ${root.conversationId} in (select conversation_id from messaging_participants
      where actor_entity_id = ${actorEntityId} and left_at is null) then 2
    else 3 end`;
  if (query) return page(undefined, [matchRank(root.body, query), affinity], limit);
  // Only an empty query guarantees that every local result outranks all remote ones.
  const rows = await page(local, [], limit);
  signal?.throwIfAborted();
  if (rows.length < limit)
    rows.push(
      ...(await page(ne(root.conversationId, conversationId), [affinity], limit - rows.length)),
    );
  return rows;
}

export async function contextSearch(
  ctx: RepositoryContext,
  scope: SessionIdentity,
  input: {
    query?: string;
    labelIds?: string[];
    kind?: ContextSearchKind;
    after?: string;
    limit?: number;
    conversationId?: string;
    picker?: { threadId?: string };
    editable?: boolean;
    accessRootId?: string;
    relatedToEntityId?: string;
    kinds?: readonly ContextSearchBatchKind[];
  },
  signal?: AbortSignal,
): Promise<SearchResult[]> {
  signal?.throwIfAborted();
  const { db } = ctx;
  const limit = pageSize(input.limit ?? 30);
  const query = input.query?.trim() ?? "";
  const kind = input.kind ?? "all";
  const ranked = !!input.kinds && !!query;
  const rankBy = (column: SQLWrapper) => (ranked ? matchRank(column, query) : sql<number>`0`);
  const rankOrder = (column: SQLWrapper) =>
    ranked ? [matchRank(column, query), sql`lower(${column})`] : [];
  const searches = (type: ContextSearchBatchKind) =>
    (!input.labelIds || type === "task" || type === "file") &&
    (input.kinds
      ? input.kinds.includes(type)
      : kind === type || (kind === "all" && type !== "person" && type !== "agent"));
  const picker = input.picker;
  let recordOrder: RecordSearchInput["order"] = ranked
    ? { by: "rank" }
    : { by: "id", after: input.after };
  const channels = kind === "channel" || kind === "thread";
  if (channels && input.labelIds) return [];
  if ((channels || picker) && input.conversationId) {
    const [source] = await db
      .select({ id: messagingConversations.id, subjectId: messagingConversations.subjectEntityId })
      .from(messagingConversations)
      .where(
        and(
          eq(messagingConversations.id, input.conversationId),
          channels ? eq(messagingConversations.organizationId, scope.organizationId) : undefined,
          visibleConversations(db, scope),
        ),
      );
    signal?.throwIfAborted();
    if (!source) return [];
    if (picker)
      recordOrder = {
        by: "picker",
        conversationId: source.id,
        subjectId: source.subjectId,
        threadId: picker.threadId,
      };
  }

  let anchorKind: "entity" | "message" | "conversation" | undefined;
  let anchorConversationId: string | undefined;
  let anchorReferences: ReturnType<typeof bodyMessagingReferences> = [];
  let relatedEntities: SQL | undefined;
  const anchorId = input.relatedToEntityId;
  if (anchorId) {
    const [entity] = await db
      .select({ entityType: entities.entityType })
      .from(entities)
      .where(
        and(eq(entities.organizationId, scope.organizationId), eq(entities.entityId, anchorId)),
      );
    signal?.throwIfAborted();
    if (entity && entity.entityType !== "channel") {
      const anchor = await requireRelatedAnchor(ctx, anchorId);
      signal?.throwIfAborted();
      anchorKind = "entity";
      relatedEntities = relatedIds(scope.organizationId, anchor.entityType, anchorId);
    } else {
      const [conversation] = await db
        .select({ id: messagingConversations.id })
        .from(messagingConversations)
        .where(and(eq(messagingConversations.id, anchorId), visibleConversations(db, scope)));
      signal?.throwIfAborted();
      if (conversation) {
        anchorKind = "conversation";
        anchorConversationId = conversation.id;
      } else {
        const [message] = await db
          .select({
            conversationId: messagingMessages.conversationId,
            body: messagingMessages.body,
          })
          .from(messagingMessages)
          .innerJoin(
            messagingConversations,
            eq(messagingConversations.id, messagingMessages.conversationId),
          )
          .where(
            and(
              eq(messagingMessages.id, anchorId),
              isNull(messagingMessages.deletedAt),
              visibleConversations(db, scope),
            ),
          );
        signal?.throwIfAborted();
        if (!message) throw new AccessDeniedError();
        anchorKind = "message";
        anchorConversationId = message.conversationId;
        anchorReferences = bodyMessagingReferences(message.body);
      }
      relatedEntities = sql`SELECT ${messageEntityReferences.entityId} FROM ${messageEntityReferences}
        WHERE ${messageEntityReferences.organizationId} = ${scope.organizationId}
          AND ${
            anchorKind === "message"
              ? eq(messageEntityReferences.messageId, anchorId)
              : eq(messageEntityReferences.conversationId, anchorId)
          }
        UNION SELECT ${messagingConversations.subjectEntityId} FROM ${messagingConversations}
        WHERE ${messagingConversations.id} = ${anchorConversationId}::uuid
          AND ${messagingConversations.organizationId} = ${scope.organizationId}
          AND ${messagingConversations.subjectEntityId} IS NOT NULL`;
    }
  }
  const relatedReferenceIds = (column: SQLWrapper) => sql`(
    SELECT ${column} FROM ${messageEntityReferences}
    WHERE ${messageEntityReferences.organizationId} = ${scope.organizationId}
      AND ${messageEntityReferences.entityId} = ${anchorId}
  )`;
  let relatedConversations: SQL | undefined;
  let relatedMessages: SQL | undefined;
  if (anchorId) {
    relatedConversations = sql`false`;
    relatedMessages = sql`false`;
    if (anchorKind === "entity") {
      relatedConversations = or(
        eq(messagingConversations.subjectEntityId, anchorId),
        inArray(
          messagingConversations.id,
          relatedReferenceIds(messageEntityReferences.conversationId),
        ),
      );
      relatedMessages = or(
        eq(messagingConversations.subjectEntityId, anchorId),
        inArray(messagingMessages.id, relatedReferenceIds(messageEntityReferences.messageId)),
      );
    } else if (anchorKind === "message") {
      const ids = (kind: MessagingReference["kind"]) =>
        anchorReferences.flatMap((reference) => (reference.kind === kind ? [reference.id] : []));
      const messageIds = [...ids("thread"), ...ids("message")];
      relatedConversations = or(
        eq(messagingConversations.id, anchorConversationId!),
        ...ids("channel").map((id) => eq(messagingConversations.id, id)),
      );
      relatedMessages = messageIds.length ? inArray(messagingMessages.id, messageIds) : sql`false`;
    } else {
      relatedMessages = eq(messagingMessages.conversationId, anchorConversationId!);
    }
  }
  const words = wordPrefixQuery(query);
  const results: (SearchResult & { rank?: number })[] = [];
  const bodies = new Map<string, string>();
  const branchRows: Promise<(SearchResult & { rank?: number })[]>[] = [];
  const entityTypes = searchableTypes.filter(searches);
  if (entityTypes.length)
    branchRows.push(
      searchRecords(ctx, {
        types: entityTypes,
        query,
        words,
        match: "either",
        minimum: input.editable ? "edit" : "view",
        accessRootId: input.accessRootId,
        within: relatedEntities,
        labelIds: input.labelIds,
        exclude: anchorId,
        order: recordOrder,
        limit,
        eachType: !!input.kinds,
      }).then((rows) =>
        rows.map(({ id, kind, title, rank, archived, location, locationTitle, status }) => {
          const result: SearchResult & { rank?: number } = { id, kind, title, rank };
          if (archived) result.archived = true;
          if (location) result.location = location;
          if (locationTitle) result.locationTitle = locationTitle;
          if (status) result.status = status;
          return result;
        }),
      ),
    );
  if (searches("conversation")) {
    const pending = db
      .select({
        id: messagingConversations.id,
        title: conversationDisplayName(db, scope),
        conversationKind: messagingConversations.kind,
        private: messagingConversations.private,
      })
      .from(messagingConversations)
      .where(
        and(
          visibleConversations(db, scope),
          relatedConversations,
          activeChannel(),
          query
            ? or(
                containsText(conversationName(), query),
                exists(
                  db
                    .select({ id: entities.entityId })
                    .from(entities)
                    .where(
                      and(
                        eq(entities.organizationId, messagingConversations.organizationId),
                        eq(entities.entityId, messagingConversations.subjectEntityId),
                        containsText(entities.title, query),
                      ),
                    ),
                ),
              )
            : undefined,
          input.after ? gt(messagingConversations.id, input.after) : undefined,
        ),
      )
      .orderBy(asc(messagingConversations.id))
      .limit(limit);
    branchRows.push(
      pending.then((rows) =>
        rows.map((row) => ({ ...row, kind: "conversation" as const, conversationId: row.id })),
      ),
    );
  }
  if (kind === "channel") {
    const me = alias(messagingParticipants, "me");
    const nameKey = sql`(lower(${conversationName()}), ${messagingConversations.id})`;
    const rows = await db
      .select({
        id: messagingConversations.id,
        title: sql<string>`${conversationName()}`,
        private: messagingConversations.private,
        membership: sql<ChannelMembership>`case when ${me.actorEntityId} is null then 'none'
          when ${me.leftAt} is null then 'joined' else 'left' end`,
        ...(!picker && {
          memberCount: sql<number>`(select count(*)::int from ${messagingParticipants}
          where ${messagingParticipants.conversationId} = ${messagingConversations.id}
             and ${messagingParticipants.leftAt} is null and ${approvedParticipant(db)})`,
        }),
      })
      .from(messagingConversations)
      .leftJoin(
        me,
        and(
          eq(me.conversationId, messagingConversations.id),
          eq(me.organizationId, scope.organizationId),
          inArray(
            me.actorEntityId,
            db
              .select({ id: actors.entityId })
              .from(actors)
              .where(and(eq(actors.userId, scope.userId), eq(actors.type, "human"))),
          ),
        ),
      )
      .where(
        and(
          visibleConversations(db, scope),
          eq(messagingConversations.kind, "channel"),
          eq(messagingConversations.organizationId, scope.organizationId),
          relatedConversations,
          activeChannel(),
          query ? containsText(conversationName(), query) : undefined,
          input.after
            ? sql`${nameKey} > (SELECT lower(${conversationName()}), ${messagingConversations.id}
                FROM ${messagingConversations}
                WHERE ${messagingConversations.id} = ${input.after}::uuid
                  AND ${messagingConversations.organizationId} = ${scope.organizationId}
                  AND ${visibleConversations(db, scope)} AND ${activeChannel()})`
            : undefined,
        ),
      )
      .orderBy(
        ...(picker && query ? [matchRank(conversationName(), query)] : []),
        ...(picker ? [sql`(${me.actorEntityId} is not null and ${me.leftAt} is null) desc`] : []),
        sql`lower(${conversationName()})`,
        asc(messagingConversations.id),
      )
      .limit(limit);
    signal?.throwIfAborted();
    return rows.map((row) => ({ ...row, kind: "channel" as const, conversationId: row.id }));
  }
  if (kind === "thread") {
    const filter = and(
      visibleConversations(db, scope),
      eq(messagingConversations.organizationId, scope.organizationId),
      eq(messagingConversations.kind, "channel"),
      isNull(messagingMessages.threadId),
      isNull(messagingMessages.deletedAt),
      relatedMessages,
      query
        ? or(
            matchesWords(searchDocument(messagingMessages.body), words),
            containsText(conversationName(), query),
            sql`exists (
          select 1 from messaging_messages replies where replies.conversation_id = ${messagingMessages.conversationId}
            and replies.thread_id = ${messagingMessages.id} and replies.deleted_at is null and ${matchesWords(searchDocument(sql`replies.body`), words)}
        )`,
          )
        : undefined,
      input.after ? gt(messagingMessages.id, input.after) : undefined,
    );
    const rows =
      picker && input.conversationId
        ? await threadSuggestions(ctx, input.conversationId, filter, query, limit, signal)
        : await joinMessageConversationAndAuthor(
            db
              .select({
                ...messageResultColumns(),
                conversationName: sql<string>`${conversationName()}`,
              })
              .from(messagingMessages)
              .$dynamic(),
          )
            .where(
              and(
                filter,
                sql`exists (select 1 from messaging_messages replies where replies.conversation_id = ${messagingMessages.conversationId} and replies.thread_id = ${messagingMessages.id} and replies.deleted_at is null)`,
              ),
            )
            .orderBy(asc(messagingMessages.id))
            .limit(limit);
    signal?.throwIfAborted();
    if (!picker) for (const row of rows) bodies.set(row.id, row.title);
    results.push(
      ...rows.map((row) => ({
        ...row,
        title: row.title.slice(0, 160),
        kind: "thread" as const,
        threadId: row.id,
      })),
    );
  }
  if (searches("message")) {
    const messages = db
      .select({
        ...messageResultColumns(),
        threadId: messagingMessages.threadId,
        conversationName: conversationDisplayName(db, scope),
      })
      .from(messagingMessages)
      .$dynamic();
    const pending = joinMessageConversationAndAuthor(messages)
      .where(
        and(
          visibleConversations(db, scope),
          relatedMessages,
          query ? matchesWords(searchDocument(messagingMessages.body), words) : undefined,
          isNull(messagingMessages.deletedAt),
          input.after ? gt(messagingMessages.id, input.after) : undefined,
        ),
      )
      .orderBy(asc(messagingMessages.id))
      .limit(limit);
    branchRows.push(
      pending.then((rows) => {
        for (const row of rows) bodies.set(row.id, row.title);
        return rows.map((row) => ({
          ...row,
          title: row.title.slice(0, 160),
          kind: "message" as const,
        }));
      }),
    );
  }
  if (searches("person") && input.conversationId) {
    const conversationId = input.conversationId;
    const pending = db
      .select({
        id: actors.entityId,
        title: user.name,
        image: memberPicture(sql`true`).as("picture"),
        rank: rankBy(user.name).as("text_rank"),
      })
      .from(actors)
      .innerJoin(user, eq(user.id, actors.userId))
      .leftJoin(
        member,
        and(eq(member.userId, actors.userId), eq(member.organizationId, scope.organizationId)),
      )
      // A foreign key gives every actor its entity row, so a left join returns the same rows.
      // An inner join lets PostgreSQL serve the ID order by walking every entity of the
      // organization, which is slow when a short name filter matches more people than it expects.
      .leftJoin(entities, eq(entities.entityId, actors.entityId))
      .innerJoin(
        messagingConversations,
        and(eq(messagingConversations.id, input.conversationId), visibleConversations(db, scope)),
      )
      .where(
        and(
          or(
            isNotNull(messagingConversations.subjectEntityId),
            publicChannel(),
            inArray(
              actors.entityId,
              db
                .select({ id: messagingParticipants.actorEntityId })
                .from(messagingParticipants)
                .where(
                  and(
                    eq(messagingParticipants.conversationId, input.conversationId),
                    isNull(messagingParticipants.leftAt),
                  ),
                ),
            ),
          ),
          mentionablePerson(db, scope.organizationId),
          relatedEntities ? sql`${actors.entityId} IN (${relatedEntities})` : undefined,
          anchorId ? ctx.readable(actors.entityId) : undefined,
          eq(user.emailVerified, true),
          query ? containsText(user.name, query) : undefined,
          input.after ? gt(actors.entityId, input.after) : undefined,
        ),
      );
    const pickerPeople = (threadId?: string) => {
      const candidates = db.$with("candidates").as(pending);
      // Scan activity once, and only when there are multiple people to rank.
      const activity = db
        .select({
          author: messagingMessages.authorActorEntityId,
          latest: sql`max(${messagingMessages.createdAt})`.as("latest"),
          inThread: (threadId
            ? sql`bool_or(${messagingMessages.id} = ${threadId} or ${messagingMessages.threadId} = ${threadId})`
            : sql`false`
          ).as("in_thread"),
        })
        .from(messagingMessages)
        .where(
          and(
            eq(messagingMessages.conversationId, conversationId),
            isNull(messagingMessages.deletedAt),
            sql`exists (select 1 from ${candidates} offset 1)`,
          ),
        )
        .groupBy(messagingMessages.authorActorEntityId)
        .as("activity");
      return db
        .with(candidates)
        .select({
          id: candidates.id,
          title: candidates.title,
          image: candidates.image,
          rank: candidates.rank,
        })
        .from(candidates)
        .leftJoin(activity, eq(activity.author, candidates.id))
        .orderBy(
          candidates.rank,
          ...(threadId ? [sql`coalesce(${activity.inThread},false) desc`] : []),
          sql`(${candidates.id} in (select actor_entity_id from messaging_participants
            where conversation_id = ${conversationId} and left_at is null)) desc`,
          sql`(${candidates.id} = ${ctx.scope.actorEntityId})`,
          sql`${activity.latest} desc nulls last`,
          sql`lower(${candidates.title})`,
          asc(candidates.id),
        )
        .limit(limit);
    };
    const people = picker
      ? pickerPeople(picker.threadId)
      : pending.orderBy(...rankOrder(user.name), asc(actors.entityId)).limit(limit);
    branchRows.push(
      people.then((rows) => rows.map((row) => ({ ...row, kind: "person" as const }))),
    );
  }
  if (searches("agent") && input.conversationId) {
    const pending = db
      .select({
        id: actors.entityId,
        title: userAgents.name,
        agentId: sql<
          string | null
        >`case when ${userAgents.userId} = ${scope.userId} then ${userAgents.id} end`,
        ownerName: picker ? user.name : sql<null>`null`,
        avatar: userAgents.avatarCode,
        provider: userAgents.provider,
        rank: rankBy(userAgents.name),
      })
      .from(messagingParticipants)
      .innerJoin(actors, eq(actors.entityId, messagingParticipants.actorEntityId))
      .innerJoin(userAgents, eq(userAgents.id, actors.userAgentId))
      .innerJoin(user, eq(user.id, userAgents.userId))
      .innerJoin(
        messagingConversations,
        and(
          eq(messagingConversations.id, messagingParticipants.conversationId),
          visibleConversations(db, scope),
        ),
      )
      .where(
        and(
          liveAgentMember(input.conversationId),
          or(
            eq(userAgents.userId, scope.userId),
            picker
              ? and(
                  harnessAgent,
                  eq(actors.organizationId, scope.organizationId),
                  visibleConversations(db, {
                    organizationId: scope.organizationId,
                    userId: userAgents.userId,
                  }),
                  exists(
                    db
                      .select({ id: entities.entityId })
                      .from(entities)
                      .where(
                        and(eq(entities.entityId, actors.entityId), isNull(entities.deletedAt)),
                      ),
                  ),
                )
              : undefined,
          ),
          query ? containsText(userAgents.name, query) : undefined,
          input.after ? gt(actors.entityId, input.after) : undefined,
        ),
      )
      .orderBy(...rankOrder(userAgents.name), asc(actors.entityId))
      .limit(limit);
    branchRows.push(
      pending.then((rows) =>
        rows.map(({ agentId, ownerName, ...row }) => {
          const result: SearchResult & { rank: number } = { ...row, kind: "agent" };
          if (agentId) result.agentId = agentId;
          if (ownerName) result.ownerName = ownerName;
          return result;
        }),
      ),
    );
  }
  for (const rows of await Promise.all(branchRows)) results.push(...rows);
  signal?.throwIfAborted();
  type Row = (typeof results)[number];
  const byId = (a: Row, b: Row) => a.id.localeCompare(b.id);
  const rankOf = (row: Row | undefined) => row?.rank ?? 3;
  const byRank = (a: Row, b: Row) =>
    rankOf(a) - rankOf(b) ||
    a.title.toLowerCase().localeCompare(b.title.toLowerCase()) ||
    byId(a, b);
  // Picker branches already applied their context tie-breakers before LIMIT.
  const groups = input.kinds?.map((type) => {
    const rows = results.filter((row) => row.kind === type);
    return picker ? rows : rows.sort(ranked ? byRank : byId);
  });
  if (ranked) groups?.sort((a, b) => rankOf(a[0]) - rankOf(b[0]));
  const page = (groups?.flat() ?? (picker ? results : results.sort(byId).slice(0, limit))).map(
    ({ rank: _rank, ...row }): SearchResult => row,
  );
  if (!bodies.size) return page;
  const excerpts = await messageExcerpts(
    ctx,
    db,
    scope,
    page.flatMap((row) =>
      bodies.has(row.id)
        ? [{ id: row.id, body: bodies.get(row.id)!, conversationId: row.conversationId! }]
        : [],
    ),
    signal,
  );
  signal?.throwIfAborted();
  return page.map((row) => {
    const excerpt = excerpts.get(row.id);
    return excerpt === undefined ? row : { ...row, excerpt };
  });
}
