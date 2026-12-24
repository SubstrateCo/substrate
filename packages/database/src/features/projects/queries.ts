import type { RecordArchiveState } from "@substrate/contracts/workspace";

import { archiveFilter } from "../../core/entities/archive";
import { objectProjection } from "../../core/objects/projection";
import { readableJoinedEntity } from "../../core/permissions/visibility";
import type { PermissionLevel, RepositoryContext } from "../../core/repository-context";
import { projectObject, projectProjection } from "./object";
import { projectHeader, projectHeaderOn } from "./record";
import { workspaceProjects } from "./schema";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { SelectedFieldsFlat } from "drizzle-orm/pg-core";

export function editableProject(ctx: RepositoryContext) {
  return and(
    eq(projectHeader.organizationId, ctx.scope.organizationId),
    eq(projectHeader.entityType, "project"),
    isNull(projectHeader.archivedAt),
    readableJoinedEntity(ctx.scope, projectHeader, projectHeader, "edit", ["project"]),
  );
}

export function taskDestinations(ctx: RepositoryContext) {
  const projects = workspaceProjects(ctx.scope.organizationId);
  return ctx.db
    .select({ entityId: projects.entityId, name: projectHeader.title })
    .from(projects)
    .innerJoin(projectHeader, projectHeaderOn(projects))
    .where(and(eq(projects.organizationId, ctx.scope.organizationId), editableProject(ctx)))
    .orderBy(asc(projectHeader.title), asc(projects.entityId));
}

export async function queryProjects(
  ctx: RepositoryContext,
  page: { offset?: number; limit?: number } = {},
  archived: RecordArchiveState = "active",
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
  archived: RecordArchiveState = "active",
) {
  const projects = workspaceProjects(ctx.scope.organizationId);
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
  archived: RecordArchiveState,
) {
  const projects = workspaceProjects(ctx.scope.organizationId);
  const level =
    archived === "active"
      ? sql<PermissionLevel | null>`null::permission_level`
      : sql<PermissionLevel | null>`${ctx.accessLevel(projects.entityId)}`;
  const query = ctx.db
    .select({ project: fields, level })
    .from(projects)
    .innerJoin(projectHeader, projectHeaderOn(projects))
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
