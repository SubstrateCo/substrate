import type {
  InboxConfig,
  InboxItem,
  InboxPage,
  InboxQuery,
} from "@substrate/contracts/inbox-zero";

import { pageSize, RepositoryContext } from "../../core/repository-context";
import { ValidationError } from "../../errors";
import { taskCompletions } from "../attention/task-completions";
import { excerptText } from "../context/message-references/message-excerpt";
import {
  inboxSources,
  inboxTaskItems,
  inboxTasks,
  inboxThreadItems,
  inboxThreads,
} from "./queue-queries";
import { inboxOwner } from "./sources";
import { sql } from "drizzle-orm";
import { z } from "zod";

const inboxCursor = z.strictObject({
  revision: z.int().nonnegative(),
  sourceId: z.uuid(),
  id: z.uuid(),
});

function cursorPosition(config: InboxConfig, value?: string) {
  if (value === undefined) return undefined;
  try {
    const cursor = inboxCursor.parse(JSON.parse(Buffer.from(value, "base64url").toString()));
    if (cursor.revision !== config.revision) throw new Error("Invalid cursor");
    const position = config.sources
      .filter((source) => source.enabled)
      .findIndex((source) => source.id === cursor.sourceId);
    if (position < 0) throw new Error("Invalid cursor");
    return { position, id: cursor.id };
  } catch {
    throw new ValidationError("Invalid or outdated Inbox cursor.");
  }
}

/** The owner's open work, filtered by both the caller's and owner's current access. */
export async function listInbox(
  ctx: RepositoryContext,
  config: InboxConfig,
  input: InboxQuery,
  resolvedOwnerId?: string,
): Promise<InboxPage> {
  const limit = pageSize(input.limit);
  const cursor = cursorPosition(config, input.cursor);
  const ownerId = resolvedOwnerId ?? (await inboxOwner(ctx));
  const owner = RepositoryContext.forRead(ctx.db, {
    organizationId: ctx.scope.organizationId,
    actorEntityId: ownerId,
  });
  const sources = config.sources.filter((source) => source.enabled);
  const counts: Record<string, number> = Object.fromEntries(
    config.sources.map((source) => [source.id, 0]),
  );
  const queries = [
    ...(sources.some((source) => source.kind === "tasks") ? [inboxTasks(ctx, owner)] : []),
    ...(sources.some((source) => source.kind === "channel") ? [inboxThreads(ctx, owner)] : []),
  ];
  if (!queries.length) return { config, counts, total: 0, items: [], nextCursor: null };
  const details = [
    ...(sources.some((source) => source.kind === "tasks") ? [inboxTaskItems(ctx)] : []),
    ...(sources.some((source) => source.kind === "channel") ? [inboxThreadItems()] : []),
  ];
  const [result] = await ctx.db.execute<{
    counts: Record<string, number>;
    rows: { position: number; id: string; item: InboxItem }[];
  }>(sql`
    WITH inbox_sources(id, position, kind, target_id) AS (${inboxSources(sources)}),
      queue AS (${sql.join(queries, sql` UNION ALL `)}),
      counts AS (SELECT source_id, count(*)::integer AS count FROM queue GROUP BY source_id),
      page AS MATERIALIZED (
        SELECT source_id, position, id, kind FROM queue
        ${cursor ? sql`WHERE (position, id) > (${cursor.position}::integer, ${cursor.id}::uuid)` : sql``}
        ORDER BY position, id LIMIT ${limit + 1}
      ),
      items AS MATERIALIZED (${sql.join(details, sql` UNION ALL `)})
    SELECT
      coalesce((SELECT jsonb_object_agg(source_id, count) FROM counts), '{}'::jsonb) AS counts,
      coalesce((SELECT jsonb_agg(to_jsonb(items) ORDER BY position, id) FROM items), '[]'::jsonb) AS rows
  `);
  Object.assign(counts, result!.counts);
  const rows = result!.rows.slice(0, limit);
  const items = rows.map((row) => row.item);
  const tasks = items.filter((item) => item.kind === "task");
  const completions = await taskCompletions(
    ctx,
    tasks.map((task) => ({
      entityId: task.entityId,
      projectEntityId: task.projectId,
      status: task.status,
    })),
  );
  for (const item of items) {
    if (item.kind === "task") item.completion = completions.get(item.entityId) ?? null;
    else {
      item.excerpt = excerptText(item.excerpt, new Map<string, string>());
      item.createdAt = new Date(item.createdAt).toISOString();
    }
  }
  const last = rows.at(-1);
  return {
    config,
    counts,
    total: Object.values(counts).reduce((sum, count) => sum + count, 0),
    items,
    nextCursor:
      result!.rows.length > limit && last
        ? Buffer.from(
            JSON.stringify({
              revision: config.revision,
              sourceId: last.item.sourceId,
              id: last.id,
            }),
          ).toString("base64url")
        : null,
  };
}
