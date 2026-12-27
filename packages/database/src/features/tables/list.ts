import type { TableView } from "@substrate/contracts/tables/input";

import { requireAppsEnabled } from "../../core/apps/access";
import { headerAlias, headerOn } from "../../core/entities/header";
import { readableJoinedEntity } from "../../core/permissions/visibility";
import type { RepositoryContext } from "../../core/repository-context";
import { containsText } from "../../core/search/matching";
import { dataTables } from "./schema";
import { and, eq, or, sql } from "drizzle-orm";

const header = headerAlias("table_list_header");

function matchingTables(ctx: RepositoryContext, query?: string) {
  return and(
    eq(dataTables.organizationId, ctx.scope.organizationId),
    readableJoinedEntity(ctx.scope, header, header, "view", ["table"]),
    query
      ? or(
          containsText(header.title, query),
          sql`exists (select 1 from jsonb_array_elements_text(${dataTables.aliases}) alias(value)
            where ${containsText(sql`alias.value`, query)})`,
          sql`exists (select 1 from jsonb_array_elements(${dataTables.terms}) term(value)
            where ${containsText(sql`term.value->>'name'`, query)}
              or ${containsText(sql`term.value->>'definition'`, query)})`,
        )
      : undefined,
  );
}

function selection(ctx: RepositoryContext) {
  return ctx.db
    .select({
      entityId: dataTables.entityId,
      name: header.title,
      description: dataTables.description,
      aliases: dataTables.aliases,
      terms: dataTables.terms,
      rules: dataTables.rules,
      actions: dataTables.actions,
      rowCount: dataTables.rowCount,
      views: sql<Pick<TableView, "id" | "name">[]>`to_jsonb(ARRAY(
        SELECT jsonb_build_object('id', item->>'id', 'name', item->>'name')
        FROM jsonb_array_elements(${dataTables.views}) WITH ORDINALITY AS saved(item, position)
        ORDER BY position
      ))`,
      schemaVersion: dataTables.schemaVersion,
      archived: sql<boolean>`${header.archivedAt} IS NOT NULL`,
    })
    .from(dataTables)
    .innerJoin(header, headerOn(header, dataTables));
}

export async function listTables(ctx: RepositoryContext) {
  await requireAppsEnabled(ctx, ["tables"]);
  return selection(ctx).where(matchingTables(ctx)).orderBy(header.title, dataTables.entityId);
}

export async function listTablePage(
  ctx: RepositoryContext,
  input: { query?: string; after?: { name: string; id: string }; limit: number },
) {
  await requireAppsEnabled(ctx, ["tables"]);
  const matches = matchingTables(ctx, input.query);
  const rows = await selection(ctx)
    .where(
      and(
        matches,
        input.after
          ? sql`(${header.title}, ${dataTables.entityId}) > (${input.after.name}, ${input.after.id}::uuid)`
          : undefined,
      ),
    )
    .orderBy(header.title, dataTables.entityId)
    .limit(input.limit + 1);
  // The preview threshold applies to all matches, not just this page or its remaining rows.
  if (rows.length > 5) return { rows, includeColumns: false };
  if (!input.after && rows.length <= input.limit) return { rows, includeColumns: true };
  const candidates = await ctx.db
    .select({ id: dataTables.entityId })
    .from(dataTables)
    .innerJoin(header, headerOn(header, dataTables))
    .where(matches)
    .limit(6);
  return { rows, includeColumns: candidates.length <= 5 };
}
