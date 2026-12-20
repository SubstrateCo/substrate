import type { RecordArchiveFilter } from "@substrate/contracts/crm/input";

import { archiveFilter } from "../../core/entities/archive";
import { objectProjection } from "../../core/objects/projection";
import type { PermissionLevel, RepositoryContext } from "../../core/repository-context";
import { projectObject, projectProjection } from "./object";
import { projectHeader, projectHeaderOn } from "./record";
import { projects } from "./schema";
import { and, asc, eq, sql } from "drizzle-orm";
import type { SelectedFieldsFlat } from "drizzle-orm/pg-core";

export async function queryProjects(
  ctx: RepositoryContext,
  page: { offset?: number; limit?: number } = {},
  archived: RecordArchiveFilter = "active",
) {
  const rows = await projectRows(ctx, projectProjection(ctx.scope.organizationId), page, archived);
  return rows.map((row) => ({
    ...row.project,
    ...(archived !== "active" && { level: row.level ?? undefined }),
  }));
}

/** The IDs, names and archive state an agent's project list shows. */
export async function queryProjectSummaries(
  ctx: RepositoryContext,
  page: { offset?: number; limit?: number } = {},
  archived: RecordArchiveFilter = "active",
) {
  const rows = await projectRows(
    ctx,
    {
      entityId: projects.entityId,
      ...objectProjection(projectObject(ctx.scope.organizationId), ["name"]),
      archivedAt: projectHeader.archivedAt,
    },
    page,
    archived,
  );
  return rows.map((row) => row.project);
}

async function projectRows<T extends SelectedFieldsFlat>(
  ctx: RepositoryContext,
  fields: T,
  page: { offset?: number; limit?: number },
  archived: RecordArchiveFilter,
) {
  const level =
    archived === "active"
      ? sql<PermissionLevel | null>`null::permission_level`
      : sql<PermissionLevel | null>`${ctx.accessLevel(projects.entityId)}`;
  const query = ctx.db
    .select({ project: fields, level })
    .from(projects)
    .innerJoin(projectHeader, projectHeaderOn)
    .where(
      and(
        eq(projects.organizationId, ctx.scope.organizationId),
        ctx.readable(projects.entityId, "view", "project"),
        archiveFilter(projectHeader, archived),
      ),
    )
    .orderBy(asc(projectHeader.title), asc(projects.entityId))
    .offset(page.offset ?? 0);
  return page.limit === undefined ? query : query.limit(page.limit);
}
