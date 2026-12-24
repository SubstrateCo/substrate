import type { McpInput, McpOutput } from "@substrate/contracts/agent-tools/tools";
import type { TaskRecordType } from "@substrate/contracts/tasks/records";

import { joinActorAccount } from "../../../core/actors/joined-profile";
import { actors } from "../../../core/actors/schema";
import type { RepositoryContext } from "../../../core/repository-context";
import { searchDocument } from "../../../core/search/indexing";
import { containsText, matchesWords, wordPrefixQuery } from "../../../core/search/matching";
import type { SessionIdentity } from "../../../core/session/identity";
import { ValidationError } from "../../../errors";
import { searchableTypes, searchRecords, type SearchableType } from "../../context/records/search";
import { visibleConversations } from "../../messaging/access";
import { activeChannel, conversationName } from "../../messaging/channel-record";
import { messagingConversations, messagingMessages } from "../../messaging/schema";
import { taskScalars } from "../../tasks/object";
import { workspaceTasks } from "../../tasks/tasks.schema";
import { excerpt, iso } from "../formatting";
import { authorSelection } from "../messaging/authors";
import { newest, newestFirstPagination } from "../pagination";
import { recordsOfMessages } from "./links";
import { and, desc, eq, inArray, isNull, sql, type SQL, type SQLWrapper } from "drizzle-orm";

type Timestamp = Date | string;
type Task = ReturnType<typeof workspaceTasks>["$inferSelect"];
type WorkRow =
  | {
      type: Exclude<SearchableType, TaskRecordType>;
      id: string;
      title: string;
      archived: boolean;
      location: string | null;
      locationTitle: string | null;
      at: Date;
    }
  | { type: "project"; id: string; title: string; archived: boolean; at: Date }
  | {
      type: "task";
      id: string;
      title: string;
      projectId: string;
      projectName: string;
      status: Task["status"];
      priority: Task["priority"];
      dueDate: Task["dueDate"];
      at: Date;
    };
type WorkType = Extract<SearchableType, NonNullable<McpInput<"search">["type"]>>;
type Page = ReturnType<typeof newestFirstPagination>;

function window(p: Page, time: SQL, id: SQLWrapper) {
  return {
    take: p.take,
    older: p.before
      ? sql`(${time}, ${id}) < (${p.before.at}::timestamptz, ${p.before.id}::uuid)`
      : undefined,
  };
}

export async function newestPage<T extends { id: string; at: Timestamp }>(
  p: Page,
  branches: Promise<T[]>[],
) {
  const rows = (await Promise.all(branches))
    .flat()
    .map((row) => ({ id: row.id, ms: Date.parse(iso(row.at)), row }));
  // Ties fall back to ID, newest first like the SQL order. UUID text sorts like the UUID.
  rows.sort((a, b) => {
    if (a.ms !== b.ms) return b.ms - a.ms;
    if (a.id === b.id) return 0;
    return a.id < b.id ? 1 : -1;
  });
  const page = p.page(rows, (row) => row);
  return { items: page.items.map(({ row }) => row), nextCursor: page.nextCursor };
}

export function mcpSearchQueries(ctx: RepositoryContext, identity: SessionIdentity) {
  const { db, scope } = ctx;
  const tasks = workspaceTasks(scope.organizationId);
  const { priority, dueDate } = taskScalars(scope.organizationId);

  /**
   * Records from the shared search, newest update first, with extra task fields.
   */
  const workRows = async (
    types: readonly WorkType[],
    match: McpInput<"search">["match"],
    query: string,
    p: Page,
  ) => {
    const rows = await searchRecords(ctx, {
      types,
      query,
      words: wordPrefixQuery(query),
      match,
      order: { by: "updated", before: p.before },
      limit: p.take,
    });
    const taskIds = rows.flatMap((row) => (row.kind === "task" ? [row.id] : []));
    const details = new Map(
      (taskIds.length
        ? await db
            .select({ id: tasks.entityId, priority, dueDate })
            .from(tasks)
            .where(
              and(eq(tasks.organizationId, scope.organizationId), inArray(tasks.entityId, taskIds)),
            )
        : []
      ).map((row) => [row.id, row]),
    );
    return rows.flatMap((row): WorkRow[] => {
      const at = new Date(Number(row.updatedAt));
      if (row.kind === "project")
        return [
          { id: row.id, title: row.title, archived: row.archived, at, type: "project" as const },
        ];
      if (row.kind !== "task")
        return [
          {
            id: row.id,
            title: row.title,
            type: row.kind,
            archived: row.archived,
            location: row.location,
            locationTitle: row.locationTitle,
            at,
          },
        ];
      const detail = details.get(row.id);
      if (!detail || !row.location || !row.status) return [];
      return [
        {
          id: row.id,
          title: row.title,
          projectId: row.location,
          projectName: row.locationTitle ?? "",
          status: row.status,
          priority: detail.priority,
          dueDate: detail.dueDate,
          at,
          type: "task" as const,
        },
      ];
    });
  };
  const wanted = (type: string | undefined) =>
    searchableTypes.filter((kind): kind is WorkType => !type || type === kind);

  const conversationRows = (query: string, p: Page) => {
    const lastActivity = newest(
      sql`coalesce((select max(m.created_at) from ${messagingMessages} m
        where m.conversation_id = ${messagingConversations.id}), ${messagingConversations.createdAt})`,
    );
    const { take, older } = window(p, lastActivity, messagingConversations.id);
    return db
      .select({
        id: messagingConversations.id,
        title: sql<string>`${conversationName()}`,
        kind: messagingConversations.kind,
        at: lastActivity,
      })
      .from(messagingConversations)
      .where(
        and(
          visibleConversations(db, identity),
          activeChannel(),
          containsText(conversationName(), query),
          older,
        ),
      )
      .orderBy(desc(lastActivity), desc(messagingConversations.id))
      .limit(take)
      .then((rows) => rows.map((row) => ({ ...row, type: "conversation" as const })));
  };

  const messageRows = (words: SQL, p: Page, input: McpInput<"search">) => {
    const createdAt = newest(messagingMessages.createdAt);
    const { take, older } = window(p, createdAt, messagingMessages.id);
    return joinActorAccount(
      db
        .select({
          id: messagingMessages.id,
          conversationId: messagingMessages.conversationId,
          threadId: messagingMessages.threadId,
          author: authorSelection(identity.userId),
          body: messagingMessages.body,
          at: createdAt,
        })
        .from(messagingMessages)
        .innerJoin(
          messagingConversations,
          eq(messagingConversations.id, messagingMessages.conversationId),
        )
        .innerJoin(actors, eq(actors.entityId, messagingMessages.authorActorEntityId))
        .$dynamic(),
    )
      .where(
        and(
          visibleConversations(db, identity),
          isNull(messagingMessages.deletedAt),
          matchesWords(searchDocument(messagingMessages.body), words),
          input.since
            ? sql`${messagingMessages.createdAt} >= ${input.since}::timestamptz`
            : undefined,
          input.until
            ? sql`${messagingMessages.createdAt} < ${input.until}::timestamptz`
            : undefined,
          input.settled === undefined
            ? undefined
            : sql`exists (
                 select 1 from ${messagingMessages} root
                 where root.conversation_id = ${messagingMessages.conversationId}
                   and root.id = coalesce(${messagingMessages.threadId}, ${messagingMessages.id})
                   and (root.settled_at is not null) = ${input.settled}
               )`,
          older,
        ),
      )
      .orderBy(desc(createdAt), desc(messagingMessages.id))
      .limit(take)
      .then((rows) => rows.map((row) => ({ ...row, type: "message" as const })));
  };

  type Rows<F extends (...args: never[]) => Promise<unknown[]>> = Awaited<ReturnType<F>>[number];

  async function names(input: McpInput<"search">): Promise<McpOutput<"search">> {
    const p = newestFirstPagination(scope, "search", input);
    const wants = (type: NonNullable<typeof input.type>) => !input.type || input.type === type;
    const branches: Promise<(WorkRow | Rows<typeof conversationRows>)[]>[] = [];
    const work = wanted(input.type);
    if (work.length) branches.push(workRows(work, "name", input.query, p));
    if (wants("conversation")) branches.push(conversationRows(input.query, p));
    const page = await newestPage(p, branches);
    return {
      nextCursor: page.nextCursor,
      items: page.items.map(({ at, ...row }) =>
        row.type === "conversation"
          ? { ...row, lastActivityAt: iso(at) }
          : { ...row, updatedAt: iso(at) },
      ),
    };
  }

  async function content(input: McpInput<"search">): Promise<McpOutput<"search">> {
    const p = newestFirstPagination(scope, "search", input);
    const words = wordPrefixQuery(input.query);
    const wants = (type: NonNullable<typeof input.type>) => !input.type || input.type === type;
    const branches: Promise<(WorkRow | Rows<typeof messageRows>)[]>[] = [];
    const work = wanted(input.type);
    if (work.length) branches.push(workRows(work, "content", input.query, p));
    if (wants("message")) branches.push(messageRows(words, p, input));
    const page = await newestPage(p, branches);
    const records = await recordsOfMessages(
      ctx,
      page.items.flatMap((row) => (row.type === "message" ? [row.id] : [])),
    );
    return {
      nextCursor: page.nextCursor,
      items: page.items.map(({ at, ...row }) => {
        if (row.type !== "message") return { ...row, updatedAt: iso(at) };
        const { body, ...message } = row;
        return {
          ...message,
          ...excerpt(body, 300),
          createdAt: iso(at),
          records: records.get(row.id) ?? [],
        };
      }),
    };
  }

  return {
    async search(input: McpInput<"search">): Promise<McpOutput<"search">> {
      if (input.match === "name" && input.type === "message")
        throw new ValidationError('Messages have no name. Search them with match "content".');
      if (input.match === "content" && input.type === "conversation")
        throw new ValidationError('Find a conversation by its name with match "name".');
      return input.match === "name" ? names(input) : content(input);
    },
  };
}
