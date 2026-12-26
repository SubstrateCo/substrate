import type { EntityType, recordTypes } from "@substrate/contracts/records";
import type { TaskStatus } from "@substrate/contracts/tasks";

import type { SQL, SQLWrapper } from "drizzle-orm";

/** The workspace selects the schema. The entity ID can be a value or a column. */
export interface RecordKey {
  organizationId: string;
  entityId: string | SQLWrapper;
}

/**
 * One structural edge of a record type, read from the domain's foreign keys or join tables.
 * `ids` returns a query with one column, `id`, of the related entity IDs. The reader checks access
 * and app state on each ID, so the query does not.
 */
type EdgeQuery = (record: { organizationId: string; entityId: string }) => SQL;
export type StructureEdge = {
  /** The name of the relation as seen from this record, such as "project" or "subtask". */
  relation: string;
} & ({ ids: EdgeQuery } | { details: EdgeQuery });

/**
 * A search condition over a type's non-title content columns, or `"title_only"` when the type has
 * no extra searchable content columns beyond `entities.title`.
 */
type ContentSearch = ((record: RecordKey, query: ContentQuery) => SQL) | "title_only";

/**
 * What differs between record types in context reads. Everything else, such as the title, the
 * archive state, the owner, the creator and the location, comes from the `entities` header.
 */
export interface RecordAdapter {
  /** The record's structural edges, which `related()` and related search follow. */
  structure: readonly StructureEdge[];
  /**
   * A search condition over the type's content columns, such as a description, for a record of
   * this type. Name search uses `entities.title` for every type, so this covers only the content.
   * Every searchable record type (`search: true`) must declare either a predicate or `"title_only"`.
   */
  contentSearch?: ContentSearch;
  /** A short state code that search results show, such as a task's status. */
  status?: (record: RecordKey) => SQL<TaskStatus | null>;
  /**
   * Messages that show on the record besides those that reference it and its own discussion's
   * thread roots, which `related()` reads for every type.
   */
  messages?: {
    /** Records whose message references also show on this record, such as a project's tasks. */
    referencedIds?: (record: { organizationId: string; entityId: string }) => SQL;
    /** Conversations whose thread roots show on this record, such as its tasks' discussions. */
    conversationIds?: (record: { organizationId: string; entityId: string }) => SQL;
  };
}

/** The query text, and the same text as a word-prefix `tsquery`. */
interface ContentQuery {
  text: string;
  words: SQL;
}

/** Record types that context reads cover. Actors are people and agents, not records. */
export type RecordAdapterType = Exclude<EntityType, "actor">;

export type RecordAdapters<Type extends RecordAdapterType = RecordAdapterType> = {
  readonly [Key in Type]: (typeof recordTypes)[Key]["search"] extends true
    ? RecordAdapter & { contentSearch: ContentSearch }
    : RecordAdapter;
};
