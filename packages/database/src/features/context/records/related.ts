import {
  contextEntityTypes,
  type ContextEntityType,
  type RelatedGroup,
} from "@substrate/contracts/context/input";
import type { MessageReferencePurpose } from "@substrate/contracts/messaging/references";
import type { EntityType } from "@substrate/contracts/records";
import type { RelationDirection } from "@substrate/contracts/records/relations";

import { joinedActorAvatar, joinedActorProvider } from "../../../core/actors/avatar";
import {
  joinActorProfile,
  joinedActorName,
  joinedActorPicture,
} from "../../../core/actors/joined-profile";
import { actors } from "../../../core/actors/schema";
import { displayTitle } from "../../../core/entities/header";
import { entities } from "../../../core/entities/schema";
import { entityLinks } from "../../../core/links/schema";
import { readableJoinedEntity } from "../../../core/permissions/visibility";
import { pageSize, type RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { visibleConversations } from "../../messaging/access";
import { conversationName } from "../../messaging/channel-record";
import { messagingConversations, messagingMessages } from "../../messaging/schema";
import { messageEntityReferences } from "../schema";
import { recordAdapter } from "./adapters";
import { and, desc, eq, isNull, or, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { alias, type PgSelectQueryBuilder } from "drizzle-orm/pg-core";

type MessagePurpose = MessageReferencePurpose | "discussion";

/** A record related to another one, as its reader may see it. */
export interface RelatedRecord {
  entityType: ContextEntityType;
  entityId: string;
  title: string;
  /** The record or its container, such as a task's project, is archived. */
  archived: boolean;
  /** The container of a child record, such as a task's project or a row's table. */
  location: string | null;
  /** A structural relation, such as "project", or a link relation, such as "related_to". */
  relation: string;
  direction: RelationDirection;
  fieldId?: string;
  label?: string;
  description?: string;
  note?: string;
}

interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface RelatedOptions {
  group?: RelatedGroup;
  cursor?: string;
  limit?: number;
  fieldId?: string;
}

const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const structureCursor = new RegExp(
  `^([a-z_]{1,40})\\|(${uuid})\\|(${uuid}|)\\|(none|outgoing|incoming)$`,
);
const linkCursor = new RegExp(`^(\\d{1,15})\\|(${uuid})$`);
const messageCursor = new RegExp(
  `^(\\d{1,15})\\|(${uuid})\\|(source|mention|association|discussion)$`,
);

function cursorParts(cursor: string | undefined, pattern: RegExp) {
  if (cursor === undefined) return undefined;
  const match = pattern.exec(cursor);
  if (!match) throw new ValidationError("Invalid cursor.");
  return match.slice(1);
}

const instant = (ms: string) =>
  sql`(timestamptz 'epoch' + ${ms}::bigint * interval '1 millisecond')`;
const millis = (column: SQLWrapper) =>
  sql<string>`(extract(epoch from date_trunc('milliseconds', ${column})) * 1000)::bigint::text`;

/** The header columns of the related entity `e` and its container `c`. */
const recordColumns = sql`rel.entity_id AS "entityId", rel.entity_type AS "entityType",
  ${displayTitle({ entityType: sql`rel.entity_type`, title: sql`rel.title` })} AS title,
  (rel.archived_at IS NOT NULL OR rel_container.archived_at IS NOT NULL) AS archived,
  CASE WHEN rel.access_entity_id <> rel.entity_id THEN rel.access_entity_id END AS location`;

const relColumns = alias(entities, "rel");
const relContainerColumns = alias(entities, "rel_container");

function relatedEntity(ctx: RepositoryContext, id: SQL) {
  return sql`JOIN entities rel ON rel.organization_id = ${ctx.scope.organizationId} AND rel.entity_id = ${id}
    JOIN entities rel_container ON rel_container.organization_id = rel.organization_id AND rel_container.entity_id = rel.access_entity_id
    WHERE rel.entity_type IN (${sql.join(
      contextEntityTypes.map((type) => sql`${type}`),
      sql`, `,
    )}) AND ${readableJoinedEntity(ctx.scope, relColumns, relContainerColumns, "view", contextEntityTypes)}`;
}

/** The anchor of a context read: a record of a context type that the reader can open. */
export async function requireRelatedAnchor(ctx: RepositoryContext, entityId: string) {
  const { entity } = await ctx.requireAccess(entityId, "view");
  const type = contextEntityTypes.find((target) => target === entity.entityType);
  if (!type) throw new AccessDeniedError();
  return { ...entity, entityType: type };
}

/** A query of the IDs that a record's structure edges reach, in a column named `id`. */
function structureIds(organizationId: string, type: ContextEntityType, entityId: string) {
  const edges = recordAdapter(type).structure;
  if (!edges.length) return undefined;
  return sql.join(
    edges.map((edge) =>
      "details" in edge
        ? sql`SELECT ${edge.relation}::text AS relation, edge.*
              FROM (${edge.details({ organizationId, entityId })}) edge`
        : sql`SELECT ${edge.relation}::text AS relation, edge.id,
              ''::text AS field_id, NULL::text AS label, NULL::text AS description,
              NULL::text AS note, 'none'::text AS direction
              FROM (${edge.ids({ organizationId, entityId })}) edge(id)`,
    ),
    sql` UNION ALL `,
  );
}

/** The other end of each link of `entityId`. */
const linkedId = (entityId: string) => sql`CASE WHEN ${entityLinks.sourceEntityId} = ${entityId}
  THEN ${entityLinks.targetEntityId} ELSE ${entityLinks.sourceEntityId} END`;

/**
 * A query of every record ID one hop from the record: its structure edges and its links in both
 * directions. Access is not checked here.
 */
export function relatedIds(organizationId: string, type: ContextEntityType, entityId: string) {
  const structure = structureIds(organizationId, type, entityId);
  const links = sql`SELECT ${linkedId(entityId)} FROM ${entityLinks}
    WHERE ${entityLinks.organizationId} = ${organizationId}
      AND (${entityLinks.sourceEntityId} = ${entityId} OR ${entityLinks.targetEntityId} = ${entityId})`;
  return structure ? sql`SELECT structure.id FROM (${structure}) structure UNION ${links}` : links;
}

type RecordRow = Omit<RelatedRecord, "direction"> & { direction?: RelationDirection };

async function structurePage(
  ctx: RepositoryContext,
  type: ContextEntityType,
  entityId: string,
  cursor: string | undefined,
  limit: number,
  fieldId?: string,
): Promise<Page<RelatedRecord>> {
  const structure = structureIds(ctx.scope.organizationId, type, entityId);
  if (!structure) return { items: [], nextCursor: null };
  const after = cursorParts(cursor, structureCursor);
  const rows = await ctx.db.execute<
    Omit<RelatedRecord, "fieldId" | "label" | "description" | "note"> & {
      fieldId: string;
      label: string | null;
      description: string | null;
      note: string | null;
    }
  >(sql`SELECT r.relation, r.field_id AS "fieldId", r.label, r.description, r.note,
      r.direction, ${recordColumns}
    FROM (${structure}) r ${relatedEntity(ctx, sql`r.id`)}
      AND (rel.entity_id <> ${entityId} OR r.field_id <> '')
      ${fieldId ? sql`AND r.field_id = ${fieldId}` : sql``}
      ${
        after
          ? sql`AND (r.relation, rel.entity_id, r.field_id, r.direction)
        > (${after[0]}::text, ${after[1]}::uuid, ${after[2]}::text, ${after[3]}::text)`
          : sql``
      }
    ORDER BY r.relation, rel.entity_id, r.field_id, r.direction LIMIT ${limit + 1}`);
  const items = rows.slice(0, limit).map(({ fieldId, label, description, note, ...row }) => ({
    ...row,
    ...(fieldId && { fieldId }),
    ...(label !== null && { label }),
    ...(description !== null && { description }),
    ...(note !== null && { note }),
  }));
  const last = rows.length > limit ? items.at(-1) : undefined;
  return {
    items,
    nextCursor: last
      ? `${last.relation}|${last.entityId}|${last.fieldId ?? ""}|${last.direction}`
      : null,
  };
}

async function linkPage(
  ctx: RepositoryContext,
  entityId: string,
  cursor: string | undefined,
  limit: number,
): Promise<Page<RelatedRecord>> {
  const before = cursorParts(cursor, linkCursor);
  const created = sql`date_trunc('milliseconds', ${entityLinks.createdAt})`;
  const rows = await ctx.db.execute<RecordRow & { at: string; linkId: string }>(sql`
    SELECT ${entityLinks.id} AS "linkId", ${entityLinks.relationType} AS relation,
      CASE WHEN ${entityLinks.relationType} = 'related_to' THEN 'none'
        WHEN ${entityLinks.sourceEntityId} = ${entityId} THEN 'outgoing' ELSE 'incoming' END AS direction,
      ${millis(entityLinks.createdAt)} AS at, ${recordColumns}
    FROM ${entityLinks} ${relatedEntity(ctx, linkedId(entityId))}
      AND ${entityLinks.organizationId} = ${ctx.scope.organizationId}
      AND (${entityLinks.sourceEntityId} = ${entityId} OR ${entityLinks.targetEntityId} = ${entityId})
      ${before ? sql`AND (${created}, ${entityLinks.id}) < (${instant(before[0]!)}, ${before[1]}::uuid)` : sql``}
    ORDER BY ${created} DESC, ${entityLinks.id} DESC LIMIT ${limit + 1}`);
  const page = rows.slice(0, limit);
  const last = rows.length > limit ? page.at(-1) : undefined;
  return {
    items: page.map(({ at: _at, linkId: _linkId, ...row }) => ({
      ...row,
      direction: row.direction ?? "none",
    })),
    nextCursor: last ? `${last.at}|${last.linkId}` : null,
  };
}

/** Joins each message reference to its message, conversation and author actor. */
export function joinReferenceMessages<T extends PgSelectQueryBuilder>(query: T) {
  return query
    .innerJoin(messagingMessages, eq(messagingMessages.id, messageEntityReferences.messageId))
    .innerJoin(
      messagingConversations,
      eq(messagingConversations.id, messageEntityReferences.conversationId),
    )
    .innerJoin(actors, eq(actors.entityId, messagingMessages.authorActorEntityId));
}

async function messagePage(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  type: ContextEntityType,
  entityId: string,
  cursor: string | undefined,
  limit: number,
) {
  const { db } = ctx;
  const record = { organizationId: ctx.scope.organizationId, entityId };
  const extra = recordAdapter(type).messages;
  const before = cursorParts(cursor, messageCursor);
  const createdAt = sql`date_trunc('milliseconds', ${messagingMessages.createdAt})`;
  const older = before
    ? sql`(${createdAt}, ${messagingMessages.id}) < (${instant(before[0]!)}, ${before[1]}::uuid)`
    : undefined;
  const referencedIds = extra?.referencedIds?.(record);
  const conversationIds = extra?.conversationIds?.(record);
  const rank = (purpose: SQL) =>
    sql`CASE ${purpose} WHEN 'source' THEN 3 WHEN 'association' THEN 2 ELSE 1 END`;
  /**
   * The message is a thread root of a discussion that the second query reads. Its reference and
   * its message share their conversation, so the reader can see both rows or neither.
   */
  const inDiscussion = sql`coalesce((${messagingMessages.threadId} IS NULL
    AND ${messagingMessages.deletedAt} IS NULL
    AND (${messagingConversations.subjectEntityId} = ${entityId}
      ${conversationIds ? sql`OR ${messagingConversations.id} IN (${conversationIds})` : sql``})), false)`;
  /** Another reference of the message to the record ranks higher: source, association, mention. */
  const outranked = sql`EXISTS (SELECT 1 FROM ${messageEntityReferences} preferred
    WHERE preferred.organization_id = ${ctx.scope.organizationId}
      AND preferred.message_id = ${messageEntityReferences.messageId}
      AND (preferred.entity_id = ${entityId}
        ${referencedIds ? sql`OR preferred.entity_id IN (${referencedIds})` : sql``})
      AND (${rank(sql`preferred.purpose`)} > ${rank(sql`${messageEntityReferences.purpose}`)}
        OR (${rank(sql`preferred.purpose`)} = ${rank(sql`${messageEntityReferences.purpose}`)}
          AND preferred.entity_id < ${messageEntityReferences.entityId})))`;
  const discussionSubject = alias(entities, "discussion_subject");
  const discussionSubjectOn = and(
    eq(discussionSubject.organizationId, messagingConversations.organizationId),
    eq(discussionSubject.entityId, messagingConversations.subjectEntityId),
  );
  const message = {
    messageId: messagingMessages.id,
    conversationId: messagingConversations.id,
    conversationName: sql<
      string | null
    >`coalesce(${conversationName()}, ${discussionSubject.title})`,
    /** The type of the record whose discussion holds the message, if any. */
    discussionType: sql<EntityType | null>`${discussionSubject.entityType}`,
    body: sql<string>`case when ${messagingMessages.deletedAt} is null then ${messagingMessages.body} else '' end`,
    deletedAt: messagingMessages.deletedAt,
    threadId: messagingMessages.threadId,
    authorName: joinedActorName(),
    authorImage: joinedActorPicture(),
    authorAvatar: joinedActorAvatar(),
    authorProvider: joinedActorProvider(),
    authorType: actors.type,
    createdAt: messagingMessages.createdAt,
    at: millis(messagingMessages.createdAt),
    replyCount: sql<number>`(select count(*)::int from ${messagingMessages} replies where replies.conversation_id = ${messagingMessages.conversationId} and replies.thread_id = coalesce(${messagingMessages.threadId}, ${messagingMessages.id}) and replies.deleted_at is null)`,
  };
  const purpose = sql<MessagePurpose>`${messageEntityReferences.purpose}::text`;
  const referenced = joinActorProfile(
    joinReferenceMessages(
      db
        .select({ ...message, purpose })
        .from(messageEntityReferences)
        .$dynamic(),
    ).leftJoin(discussionSubject, discussionSubjectOn),
    ctx.scope.organizationId,
  )
    .where(
      and(
        eq(messageEntityReferences.organizationId, ctx.scope.organizationId),
        or(
          eq(messageEntityReferences.entityId, entityId),
          referencedIds
            ? sql`${messageEntityReferences.entityId} IN (${referencedIds})`
            : undefined,
        ),
        sql`NOT ${inDiscussion}`,
        sql`NOT ${outranked}`,
        visibleConversations(db, identity),
        older,
      ),
    )
    .orderBy(desc(createdAt), desc(messagingMessages.id), desc(purpose))
    .limit(limit + 1);
  const discussion = sql<MessagePurpose>`'discussion'::text`;
  const discussions = joinActorProfile(
    db
      .select({ ...message, purpose: discussion })
      .from(messagingMessages)
      .innerJoin(
        messagingConversations,
        eq(messagingConversations.id, messagingMessages.conversationId),
      )
      .leftJoin(discussionSubject, discussionSubjectOn)
      .innerJoin(actors, eq(actors.entityId, messagingMessages.authorActorEntityId))
      .$dynamic(),
    ctx.scope.organizationId,
  )
    .where(
      and(
        eq(messagingConversations.organizationId, ctx.scope.organizationId),
        or(
          eq(messagingConversations.subjectEntityId, entityId),
          conversationIds ? sql`${messagingConversations.id} IN (${conversationIds})` : undefined,
        ),
        isNull(messagingMessages.threadId),
        isNull(messagingMessages.deletedAt),
        visibleConversations(db, identity),
        older,
      ),
    )
    .orderBy(desc(createdAt), desc(messagingMessages.id))
    .limit(limit + 1);
  const rows = (await Promise.all([referenced, discussions])).flat();
  const descending = (x: bigint | string, y: bigint | string) => {
    if (x === y) return 0;
    return x < y ? 1 : -1;
  };
  rows.sort(
    (a, b) => descending(BigInt(a.at), BigInt(b.at)) || descending(a.messageId, b.messageId),
  );
  const page = rows.slice(0, limit);
  const last = rows.length > limit ? page.at(-1) : undefined;
  return {
    items: page.map(({ at: _at, ...row }) => row),
    nextCursor: last ? `${last.at}|${last.messageId}|${last.purpose}` : null,
  };
}

/**
 * Everything one hop from a record that the reader can open: its structural records, its links
 * in both directions, and the messages that reference or discuss it, newest first. Each group is
 * one page; name a group and pass its cursor for the next page.
 */
export async function related(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  entityId: string,
  options: RelatedOptions = {},
) {
  if (options.cursor !== undefined && !options.group)
    throw new ValidationError("A cursor pages one group: name the group.");
  if (options.fieldId && options.group && options.group !== "structure")
    throw new ValidationError("fieldId filters structure: use group structure.");
  const anchor = await requireRelatedAnchor(ctx, entityId);
  const limit = pageSize(options.limit ?? 50);
  const wants = (group: RelatedGroup) =>
    (!options.fieldId || group === "structure") && (!options.group || options.group === group);
  const cursor = (group: RelatedGroup) => (options.group === group ? options.cursor : undefined);
  const [structure, links, messages] = await Promise.all([
    wants("structure")
      ? structurePage(ctx, anchor.entityType, entityId, cursor("structure"), limit, options.fieldId)
      : undefined,
    wants("links") ? linkPage(ctx, entityId, cursor("links"), limit) : undefined,
    wants("messages")
      ? messagePage(ctx, identity, anchor.entityType, entityId, cursor("messages"), limit)
      : undefined,
  ]);
  return { structure, links, messages };
}
