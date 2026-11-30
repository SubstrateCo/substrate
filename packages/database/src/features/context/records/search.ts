import { recordTypesWith } from "@substrate/contracts/records";
import type { TaskStatus } from "@substrate/contracts/tasks";

import { displayTitle } from "../../../core/entities/header";
import { readableFromCte, withVisibility } from "../../../core/permissions/visibility";
import type { RepositoryContext } from "../../../core/repository-context";
import { searchDocument } from "../../../core/search/indexing";
import { containsText, matchesWords, matchRank } from "../../../core/search/matching";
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
  minimum?: "view" | "edit";
  /** A query of entity IDs, in its first column, that results must be in. */
  within?: SQL;
  /** A record that results leave out, such as the anchor of a related search. */
  exclude?: string;
  order:
    | { by: "id"; after?: string }
    | { by: "rank" }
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
  // A record without a title, such as a table row, is found by the label views show for it.
  const name = sql`(${containsText(sql`rec.title`, input.query)}
    OR (btrim(rec.title) = '' AND ${containsText(title, input.query)}))`;
  const content = types.flatMap((type) => {
    const search = recordAdapter(type).contentSearch;
    if (!search) return [];
    const key = { organizationId: ctx.scope.organizationId, entityId: sql`rec.entity_id` };
    return [
      sql`(rec.entity_type = ${type} AND ${search({ ...key, title: sql`rec.title` }, { text: input.query, words: input.words })})`,
    ];
  });
  const anyContent = content.length ? sql`(${sql.join(content, sql` OR `)})` : sql`false`;
  if (input.match === "name") return name;
  // Content search matches whole words and word starts, in the title as well as the content, so
  // types without content columns are found by the words of their title.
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
  const ranked = input.order.by === "rank";
  const order = input.order;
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
  } else orderBy = sql`${matchRank(title, input.query)}, lower(${title}), rec.entity_id`;
  const conditions = [
    sql`rec.organization_id = ${ctx.scope.organizationId}`,
    sql`rec.entity_type IN (${typeList(types)})`,
    sql`rec.deleted_at IS NULL`,
    readableFromCte(ctx.scope, sql`rec.entity_id`, input.minimum ?? "view"),
    input.minimum === "edit" ? sql`rec.archived_at IS NULL AND loc.archived_at IS NULL` : undefined,
    input.query ? matchCondition(ctx, types, input) : undefined,
    input.within ? sql`rec.entity_id IN (${input.within})` : undefined,
    input.exclude ? sql`rec.entity_id <> ${input.exclude}::uuid` : undefined,
    position,
  ].filter((condition) => condition !== undefined);
  return sql`(SELECT rec.entity_id AS id, rec.entity_type AS kind, ${title} AS title,
      (rec.archived_at IS NOT NULL OR loc.archived_at IS NOT NULL) AS archived,
      CASE WHEN rec.access_entity_id <> rec.entity_id THEN rec.access_entity_id END AS location,
      CASE WHEN rec.access_entity_id <> rec.entity_id THEN ${displayTitle(container)} END AS "locationTitle",
      ${recordStatus({ organizationId: ctx.scope.organizationId, entityId: sql`rec.entity_id`, entityType: sql`rec.entity_type` })} AS status,
      (extract(epoch from ${updated}) * 1000)::bigint::text AS "updatedAt",
      ${ranked ? matchRank(title, input.query) : sql`0`} AS rank
    FROM entities rec
    JOIN entities loc ON loc.organization_id = rec.organization_id
      AND loc.entity_id = rec.access_entity_id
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
  if (!input.types.length) return [];
  const query = input.eachType
    ? sql.join(
        input.types.map((type) => branch(ctx, [type], input)),
        sql` UNION ALL `,
      )
    : branch(ctx, input.types, input);
  return ctx.db.execute<RecordSearchRow>(withVisibility(ctx.scope, query));
}
