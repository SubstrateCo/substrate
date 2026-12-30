import type { ReadWriteLevel } from "@substrate/contracts/access/levels";
import { recordTypesWith } from "@substrate/contracts/records";
import type { TaskStatus } from "@substrate/contracts/tasks";

import { displayTitle } from "../../../core/entities/header";
import { readableSearchEntity } from "../../../core/permissions/visibility";
import type { RepositoryContext } from "../../../core/repository-context";
import { searchDocument } from "../../../core/search/indexing";
import { containsText, matchesWords, matchRank } from "../../../core/search/matching";
import { labeledEntities } from "../../labels/repository";
import { recordAdapter, recordStatus } from "./adapters";
import { sql, type SQL } from "drizzle-orm";

/** Record types that search finds. */
export const searchableTypes = recordTypesWith("search", true);
export type SearchableType = (typeof searchableTypes)[number];

export interface RecordSearchInput {
  types: readonly SearchableType[];
  query: string;
  /** The words of `query` as a word-prefix `tsquery`, for content conditions. */
  words: SQL;
  /**
   * `name` matches any part of a title, `content` the words of the title and the types' content
   * columns, `either` a title part or the content columns.
   */
  match: "name" | "content" | "either";
  /** `edit` finds only records the reader can edit that are not archived. */
  minimum?: ReadWriteLevel;
  accessRootId?: string;
  /** A query of entity IDs, in its first column, that results must be in. */
  within?: SQL;
  labelIds?: string[];
  /** A record that results leave out, such as the anchor of a related search. */
  exclude?: string;
  order:
    | { by: "id"; after?: string }
    | { by: "rank" }
    | { by: "picker"; conversationId: string; subjectId: string | null; threadId?: string }
    | { by: "updated"; before?: { at: string; id: string } };
  limit: number;
  /** Each type gets its own page of `limit` rows instead of one shared page. */
  eachType?: boolean;
}

export type RecordSearchRow = {
  id: string;
  kind: SearchableType;
  title: string;
  archived: boolean;
  /** The container of a child record, such as a task's project, and its title. */
  location: string | null;
  locationTitle: string | null;
  status: TaskStatus | null;
  /** Milliseconds since the epoch, as text. */
  updatedAt: string;
  rank: number;
};

const record = {
  entityId: sql`rec.entity_id`,
  entityType: sql`rec.entity_type`,
  title: sql`rec.title`,
};
const container = {
  entityId: sql`loc.entity_id`,
  entityType: sql`loc.entity_type`,
  title: sql`loc.title`,
};
const updated = sql`date_trunc('milliseconds', rec.updated_at)`;

function typeList(types: readonly SearchableType[]) {
  return sql.join(
    types.map((type) => sql`${type}`),
    sql`, `,
  );
}

function matchCondition(
  ctx: RepositoryContext,
  types: readonly SearchableType[],
  input: RecordSearchInput,
) {
  const title = displayTitle(record);
  const name = sql`(${containsText(sql`rec.title`, input.query)}
    OR (btrim(rec.title) = '' AND ${containsText(title, input.query)}))`;
  const content = types.flatMap((type) => {
    const search = recordAdapter(type).contentSearch;
    if (!search || search === "title_only") return [];
    const key = { organizationId: ctx.scope.organizationId, entityId: sql`rec.entity_id` };
    return [
      sql`(rec.entity_type = ${type} AND ${search(key, { text: input.query, words: input.words })})`,
    ];
  });
  const anyContent = content.length ? sql`(${sql.join(content, sql` OR `)})` : sql`false`;
  if (input.match === "name") return name;
  if (input.match === "content")
    return sql`(${matchesWords(searchDocument(title), input.words)} OR ${anyContent})`;
  return sql`(${name} OR ${anyContent})`;
}

function branch(
  ctx: RepositoryContext,
  types: readonly SearchableType[],
  input: RecordSearchInput,
) {
  const title = displayTitle(record);
  const order = input.order;
  const rank =
    order.by === "rank" || (order.by === "picker" && input.query)
      ? matchRank(title, input.query)
      : sql`0`;
  let position: SQL | undefined;
  let orderBy: SQL;
  if (order.by === "id") {
    position = order.after ? sql`rec.entity_id > ${order.after}::uuid` : undefined;
    orderBy = sql`rec.entity_id`;
  } else if (order.by === "updated") {
    position = order.before
      ? sql`(${updated}, rec.entity_id) < (${order.before.at}::timestamptz, ${order.before.id}::uuid)`
      : undefined;
    orderBy = sql`${updated} DESC, rec.entity_id DESC`;
  } else if (order.by === "picker") {
    orderBy = sql`rank, case
      when rec.entity_id = ${order.subjectId}::uuid or rec.access_entity_id = ${order.subjectId}::uuid then 0
      when refs.in_thread then 1
      when refs.entity_id is not null then 2
      else 3 end, refs.last_used desc nulls last, lower(${title}), rec.entity_id`;
  } else orderBy = sql`${matchRank(title, input.query)}, lower(${title}), rec.entity_id`;
  const conditions = [
    sql`rec.organization_id = ${ctx.scope.organizationId}`,
    sql`rec.entity_type IN (${typeList(types)})`,
    sql`rec.deleted_at IS NULL`,
    readableSearchEntity(ctx.scope, types, input.minimum ?? "view"),
    input.accessRootId ? sql`rec.access_entity_id = ${input.accessRootId}::uuid` : undefined,
    input.minimum === "edit" ? sql`rec.archived_at IS NULL AND loc.archived_at IS NULL` : undefined,
    input.query ? matchCondition(ctx, types, input) : undefined,
    input.within ? sql`rec.entity_id IN (${input.within})` : undefined,
    input.labelIds
      ? sql`rec.entity_id IN (${labeledEntities(ctx.scope.organizationId, input.labelIds)})`
      : undefined,
    input.exclude ? sql`rec.entity_id <> ${input.exclude}::uuid` : undefined,
    position,
  ].filter((condition) => condition !== undefined);
  return sql`(SELECT rec.entity_id AS id, rec.entity_type AS kind, ${title} AS title,
      (rec.archived_at IS NOT NULL OR loc.archived_at IS NOT NULL) AS archived,
      CASE WHEN rec.access_entity_id <> rec.entity_id THEN rec.access_entity_id END AS location,
      CASE WHEN rec.access_entity_id <> rec.entity_id THEN ${displayTitle(container)} END AS "locationTitle",
      ${recordStatus({ organizationId: ctx.scope.organizationId, entityId: sql`rec.entity_id`, entityType: sql`rec.entity_type` })} AS status,
      (extract(epoch from ${updated}) * 1000)::bigint::text AS "updatedAt",
      ${rank} AS rank
    FROM entities rec
    JOIN entities loc ON loc.organization_id = rec.organization_id
      AND loc.entity_id = rec.access_entity_id
    ${order.by === "picker" ? sql`LEFT JOIN picker_refs refs ON refs.entity_id = rec.entity_id` : sql``}
    WHERE ${sql.join(conditions, sql` AND `)}
    ORDER BY ${orderBy} LIMIT ${input.limit})`;
}

/**
 * Finds records of the given types by name or content in one statement. Every type uses the
 * title on `entities`; a type's adapter adds a condition over its content columns. Results are
 * records the reader can open, of apps the organization has enabled.
 */
export async function searchRecords(
  ctx: RepositoryContext,
  input: RecordSearchInput,
): Promise<RecordSearchRow[]> {
  const types = input.labelIds
    ? input.types.filter((type) => type === "task" || type === "file")
    : input.types;
  if (!types.length || input.labelIds?.length === 0) return [];
  const query = input.eachType
    ? sql.join(
        types.map((type) => branch(ctx, [type], input)),
        sql` UNION ALL `,
      )
    : branch(ctx, types, input);
  const { order } = input;
  if (order.by !== "picker") return ctx.db.execute<RecordSearchRow>(query);
  return ctx.db.execute<RecordSearchRow>(sql`WITH picker_refs AS (
    SELECT ref.entity_id, max(ref.created_at) AS last_used,
      bool_or(m.id = ${order.threadId ?? null}::uuid OR m.thread_id = ${order.threadId ?? null}::uuid) AS in_thread
    FROM message_entity_references ref
    JOIN messaging_messages m ON m.conversation_id = ref.conversation_id AND m.id = ref.message_id
    WHERE ref.organization_id = ${ctx.scope.organizationId}
      AND ref.entity_type IN (${typeList(types)})
      AND ref.conversation_id = ${order.conversationId} AND m.deleted_at IS NULL
    GROUP BY ref.entity_id
  ) ${query}`);
}
