import type { RecordArchiveFilter } from "@substrate/contracts/crm/input";

import { archiveFilter } from "../../core/entities/archive";
import type { PermissionLevel, RepositoryContext } from "../../core/repository-context";
import { projectHeader, projectHeaderOn, projectRecord } from "./record";
import { projects } from "./schema";
import { and, asc, eq, sql } from "drizzle-orm";

export async function queryProjects(
  ctx: RepositoryContext,
  page: { offset?: number; limit?: number } = {},
  archived: RecordArchiveFilter = "active",
) {
  const level =
    archived === "active"
      ? sql<PermissionLevel | null>`null::permission_level`
      : sql<PermissionLevel | null>`${ctx.accessLevel(projects.entityId)}`;
  const query = ctx.db
    .select({ project: projectRecord, level })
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
  const rows = await (page.limit === undefined ? query : query.limit(page.limit));
  return rows.map((row) => ({
    ...row.project,
    ...(archived !== "active" && { level: row.level ?? undefined }),
  }));
}
