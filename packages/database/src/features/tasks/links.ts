import type { TaskStatus } from "@substrate/contracts/tasks";
import {
  inverseTaskLinkRelation,
  taskLinkKinds,
  taskLinkRelation,
  type TaskLinkKind,
  type TaskLinkRelation,
  type TaskLinkView,
} from "@substrate/contracts/tasks/links";

import { entities } from "../../core/entities/schema";
import { relatedPair } from "../../core/links/repository";
import { entityLinks } from "../../core/links/schema";
import { organization } from "../../core/organizations/schema";
import { readableJoinedEntity } from "../../core/permissions/visibility";
import type { Authorized, RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { recordActivities } from "../activity/activity";
import { type tasks, workspaceTasks } from "./tasks.schema";
import { and, eq, inArray, or, sql, type SQL } from "drizzle-orm";

type Task = typeof tasks.$inferSelect;

function stored(taskEntityId: string, otherEntityId: string, relation: TaskLinkRelation) {
  const forward = { sourceEntityId: taskEntityId, targetEntityId: otherEntityId };
  const backward = { sourceEntityId: otherEntityId, targetEntityId: taskEntityId };
  switch (relation) {
    case "blocks":
      return { relationType: "blocks" as const, ...forward };
    case "blocked_by":
      return { relationType: "blocks" as const, ...backward };
    case "duplicates":
      return { relationType: "duplicates" as const, ...forward };
    case "duplicated_by":
      return { relationType: "duplicates" as const, ...backward };
    case "related_to":
      return {
        relationType: "related_to" as const,
        ...relatedPair(taskEntityId, otherEntityId),
      };
    default:
      throw new ValidationError("Select a standard link type.");
  }
}

export type TaskLinkRow = {
  id: string;
  kind: TaskLinkKind;
  createdAt: unknown;
  sourceId: string;
  sourceTitle: string;
  sourceStatus: TaskStatus;
  sourceProjectId: string;
  sourceProjectName: string;
  targetId: string;
  targetTitle: string;
  targetStatus: TaskStatus;
  targetProjectId: string;
  targetProjectName: string;
};

const joinedCols = (prefix: string) => ({
  organizationId: sql.raw(`${prefix}.organization_id`),
  entityId: sql.raw(`${prefix}.entity_id`),
  entityType: sql.raw(`${prefix}.entity_type`),
  deletedAt: sql.raw(`${prefix}.deleted_at`),
  workspaceLevel: sql.raw(`${prefix}.workspace_level`),
});
const srcHeaderCols = joinedCols("src_header");
const srcProjectCols = joinedCols("src_project");
const tgtHeaderCols = joinedCols("tgt_header");
const tgtProjectCols = joinedCols("tgt_project");

function linkEnd(ctx: RepositoryContext, side: "src" | "tgt", entityIdCol: SQL) {
  const tasks = workspaceTasks(ctx.scope.organizationId);
  const headerCols = side === "src" ? srcHeaderCols : tgtHeaderCols;
  const projectCols = side === "src" ? srcProjectCols : tgtProjectCols;
  const taskAlias = sql.raw(`${side}_task`);
  const headerAlias = sql.raw(`${side}_header`);
  const projectAlias = sql.raw(`${side}_project`);
  // LATERAL + LIMIT 1 resolves each candidate link's endpoint by PK instead of letting Postgres
  // reorder entity_grants -> project -> tasks across unrelated projects.
  return sql`JOIN LATERAL (
    SELECT ${taskAlias}.entity_id, ${headerAlias}.title, ${taskAlias}.status,
      ${taskAlias}.project_entity_id, ${projectAlias}.title AS project_name
    FROM ${tasks} ${taskAlias}
    JOIN ${entities} ${headerAlias} ON ${headerAlias}.organization_id = ${taskAlias}.organization_id
      AND ${headerAlias}.entity_id = ${taskAlias}.entity_id
      AND ${headerAlias}.deleted_at IS NULL
    JOIN ${entities} ${projectAlias} ON ${projectAlias}.organization_id = ${taskAlias}.organization_id
      AND ${projectAlias}.entity_id = ${taskAlias}.project_entity_id
      AND ${projectAlias}.deleted_at IS NULL
    WHERE ${taskAlias}.organization_id = link.organization_id
      AND ${taskAlias}.entity_id = ${entityIdCol}
      AND ${readableJoinedEntity(ctx.scope, headerCols, projectCols, "view", ["task"])}
    LIMIT 1
  ) ${sql.raw(side)} ON true`;
}

function linkRows(ctx: RepositoryContext, where: SQL, from: SQL = sql`${entityLinks} link`) {
  return sql`
    SELECT link.id, link.relation_type AS kind, link.created_at AS "createdAt",
      src.entity_id AS "sourceId", src.title AS "sourceTitle", src.status AS "sourceStatus",
      src.project_entity_id AS "sourceProjectId", src.project_name AS "sourceProjectName",
      tgt.entity_id AS "targetId", tgt.title AS "targetTitle", tgt.status AS "targetStatus",
      tgt.project_entity_id AS "targetProjectId", tgt.project_name AS "targetProjectName"
    FROM ${from}
    ${linkEnd(ctx, "src", sql`link.source_entity_id`)}
    ${linkEnd(ctx, "tgt", sql`link.target_entity_id`)}
    WHERE link.organization_id = ${ctx.scope.organizationId} AND ${where}
      AND ${inArray(sql`link.relation_type`, taskLinkKinds)}
  `;
}

export function toLinkView(row: TaskLinkRow): TaskLinkView {
  return {
    id: row.id,
    kind: row.kind,
    source: {
      entityId: row.sourceId,
      title: row.sourceTitle,
      status: row.sourceStatus,
      projectEntityId: row.sourceProjectId,
      projectName: row.sourceProjectName,
    },
    target: {
      entityId: row.targetId,
      title: row.targetTitle,
      status: row.targetStatus,
      projectEntityId: row.targetProjectId,
      projectName: row.targetProjectName,
    },
    blocking:
      row.kind === "blocks" && row.sourceStatus !== "completed" && row.sourceStatus !== "canceled",
  };
}

async function linkViews(ctx: RepositoryContext, where: SQL): Promise<TaskLinkView[]> {
  const rows = await ctx.db.execute<TaskLinkRow>(
    sql`${linkRows(ctx, where)} ORDER BY link.created_at, link.id`,
  );
  return rows.map(toLinkView);
}

/**
 * A JSON array of TaskLinkRow for every link that touches a task in the project, in link order.
 * The caller checks project access and maps each row with toLinkView.
 */
export function projectTaskLinkRows(ctx: RepositoryContext, projectEntityId: string) {
  return linksAround(ctx, projectEntityId);
}

/** Like projectTaskLinkRows, for the links that touch the named tasks of the project. */
export function namedTaskLinkRows(ctx: RepositoryContext, projectEntityId: string, ids: string[]) {
  return linksAround(
    ctx,
    projectEntityId,
    sql.join(
      ids.map((id) => sql`${id}::uuid`),
      sql`, `,
    ),
  );
}

function linksAround(ctx: RepositoryContext, projectEntityId: string, named?: SQL) {
  const tasks = workspaceTasks(ctx.scope.organizationId);
  const linksOf = (end: SQL) => sql`
    SELECT * FROM ${entityLinks} end_link
    WHERE end_link.organization_id = project_task.organization_id
      AND ${end} = project_task.entity_id`;
  const sourceChosen = named
    ? sql`(src.project_entity_id = ${projectEntityId} AND src.entity_id IN (${named}))`
    : sql`src.project_entity_id = ${projectEntityId}`;
  // With stale statistics, joining headers first can repeat each link probe millions of times.
  // Collect the two ends once per selected task before resolving the linked records.
  return sql<TaskLinkRow[]>`coalesce((WITH candidates AS MATERIALIZED (
    SELECT link.id, link.organization_id, link.source_entity_id, link.target_entity_id,
      link.relation_type, link.created_at, project_task.entity_id AS matched_id
    FROM ${tasks} project_task CROSS JOIN LATERAL (
      ${linksOf(sql`end_link.source_entity_id`)}
      UNION ALL ${linksOf(sql`end_link.target_entity_id`)}
    ) link
    WHERE project_task.organization_id = ${ctx.scope.organizationId}
      AND project_task.project_entity_id = ${projectEntityId}
      ${named ? sql`AND project_task.entity_id IN (${named})` : sql``}
  )
  SELECT json_agg(l ORDER BY l."createdAt", l.id) FROM (${linkRows(
    ctx,
    sql`(link.source_entity_id = link.matched_id OR NOT ${sourceChosen})`,
    sql`candidates link`,
  )}) l), '[]'::json)`;
}

/** Every link that touches the task. The caller checks task access. */
export function linksOfTask(ctx: RepositoryContext, taskEntityId: string) {
  return linkViews(
    ctx,
    sql`(link.source_entity_id = ${taskEntityId} OR link.target_entity_id = ${taskEntityId})`,
  );
}

export async function addTaskLink(
  ctx: RepositoryContext,
  task: Authorized<Task, "edit">,
  other: Task,
  relation: TaskLinkRelation,
) {
  const { db, scope } = ctx;
  if (task.entityId === other.entityId) throw new ValidationError("A task can't link to itself.");
  const link = stored(task.entityId, other.entityId, relation);
  const pair = (source: string, target: string, kind: TaskLinkKind) =>
    and(
      eq(entityLinks.organizationId, scope.organizationId),
      eq(entityLinks.sourceEntityId, source),
      eq(entityLinks.targetEntityId, target),
      eq(entityLinks.relationType, kind),
    );
  const requireNewPair = async () => {
    const [existing] = await db
      .select({ id: entityLinks.id })
      .from(entityLinks)
      .where(pair(link.sourceEntityId, link.targetEntityId, link.relationType));
    if (existing) throw new ValidationError("These tasks already have this link.");
    if (link.relationType === "duplicates") {
      const [reverse] = await db
        .select({ id: entityLinks.id })
        .from(entityLinks)
        .where(pair(link.targetEntityId, link.sourceEntityId, "duplicates"));
      if (reverse) throw new ValidationError("These tasks are already marked as duplicates.");
    }
  };
  if (link.relationType === "blocks") {
    // Cross-project dependencies share one revision. Pair uniqueness alone cannot stop longer cycles.
    const [graph] = await db
      .select({ version: organization.taskDependencyVersion })
      .from(organization)
      .where(eq(organization.id, scope.organizationId));
    if (!graph) throw new AccessDeniedError();
    const [claimed] = await db
      .update(organization)
      .set({ taskDependencyVersion: sql`${organization.taskDependencyVersion} + 1` })
      .where(
        and(
          eq(organization.id, scope.organizationId),
          eq(organization.taskDependencyVersion, graph.version),
        ),
      )
      .returning({ id: organization.id });
    if (!claimed) throw new ConflictError("Task dependencies changed. Try again.");
    const cycle = await db.execute(sql`
      WITH RECURSIVE blocked(entity_id) AS (
        SELECT ${link.targetEntityId}::uuid
        UNION
        SELECT next.target_entity_id FROM ${entityLinks} next
        JOIN blocked ON blocked.entity_id = next.source_entity_id
        WHERE next.organization_id = ${scope.organizationId} AND next.relation_type = 'blocks'
      )
      SELECT 1 FROM blocked WHERE entity_id = ${link.sourceEntityId}::uuid LIMIT 1
    `);
    if (cycle.length) throw new ValidationError("This link would make the tasks block each other.");
  }
  const [created] = await db
    .insert(entityLinks)
    .values({
      organizationId: scope.organizationId,
      ...link,
      createdByActorEntityId: scope.actorEntityId,
    })
    .onConflictDoNothing()
    .returning();
  if (!created) {
    await requireNewPair();
    throw new ValidationError("This link would make the tasks block each other.");
  }
  await recordLinkActivity(ctx, "link_added", task, other, relation);
  await ctx.touch(task.entityId);
  return created;
}

export async function removeTaskLink(
  ctx: RepositoryContext,
  task: Authorized<Task, "edit">,
  linkId: string,
) {
  const tasks = workspaceTasks(ctx.scope.organizationId);
  const [removed] = await ctx.db
    .delete(entityLinks)
    .where(
      and(
        eq(entityLinks.organizationId, ctx.scope.organizationId),
        eq(entityLinks.id, linkId),
        inArray(entityLinks.relationType, taskLinkKinds),
        or(
          eq(entityLinks.sourceEntityId, task.entityId),
          eq(entityLinks.targetEntityId, task.entityId),
        ),
        sql`EXISTS (SELECT 1 FROM ${tasks} other WHERE other.organization_id = ${entityLinks.organizationId}
          AND other.entity_id IN (${entityLinks.sourceEntityId}, ${entityLinks.targetEntityId})
          AND other.entity_id <> ${task.entityId}
          AND ${ctx.readable(sql`other.entity_id`)})`,
      ),
    )
    .returning();
  const kind = taskLinkKinds.find((value) => value === removed?.relationType);
  if (!removed || !kind) throw new AccessDeniedError();
  const source = removed.sourceEntityId === task.entityId;
  const relation = taskLinkRelation(kind, source ? "source" : "target");
  await recordLinkActivity(
    ctx,
    "link_removed",
    task,
    { entityId: source ? removed.targetEntityId : removed.sourceEntityId },
    relation,
  );
  await ctx.touch(task.entityId);
  return removed;
}

/**
 * Records the link on both tasks, each with the relation it has. The event does not name the other
 * task, so a reader of one task learns nothing about a task they cannot open. Both are known tasks.
 */
async function recordLinkActivity(
  ctx: RepositoryContext,
  action: "link_added" | "link_removed",
  task: Task,
  other: { entityId: string; projectEntityId?: string },
  relation: TaskLinkRelation,
) {
  await recordActivities(
    ctx,
    [
      { entityId: task.entityId, action, changedFields: [relation] },
      { entityId: other.entityId, action, changedFields: [inverseTaskLinkRelation[relation]] },
    ],
    [task, other].map((end) => ({
      entityId: end.entityId,
      entityType: "task" as const,
      accessEntityId: end.projectEntityId,
    })),
  );
}
