import type { ReadWriteLevel } from "@substrate/contracts/access/levels";
import type { ExternalProvider } from "@substrate/contracts/external-assistants";
import {
  managedPicture,
  profilePicturePath,
  projectIcon,
} from "@substrate/contracts/files/pictures";
import type { ActorType } from "@substrate/contracts/records";
import type { TaskStatus } from "@substrate/contracts/tasks";
import type { PublishProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";
import type { ProjectLabel, TaskLabelChanges } from "@substrate/contracts/tasks/labels";
import { compactProjectLink } from "@substrate/contracts/tasks/links";
import {
  projectWorkspaceLevel,
  type ProjectAudience,
} from "@substrate/contracts/tasks/project-access";
import type { RecordArchiveState } from "@substrate/contracts/workspace";

import {
  activeActorCondition,
  permissionActorEntityId,
  visibleActorCondition,
} from "../../core/actors/access";
import { joinedActorAvatar, joinedActorProvider } from "../../core/actors/avatar";
import { joinedActorName } from "../../core/actors/joined-profile";
import { actors } from "../../core/actors/schema";
import { userAgents } from "../../core/actors/user-agents.schema";
import { user } from "../../core/authentication/schema";
import { requireOpenAccess } from "../../core/entities/archive";
import { entities } from "../../core/entities/schema";
import { fieldActive, requireActiveFields } from "../../core/objects/availability";
import { normalizeObjectPatch, prepareObjectPatch } from "../../core/objects/changes";
import { objectChanges } from "../../core/objects/events";
import { objectExtensionSchemas } from "../../core/objects/extensions/schema";
import { objectProjection } from "../../core/objects/projection";
import { member } from "../../core/organizations/schema";
import { accessWithoutGrant } from "../../core/permissions/repository";
import { entityGrants } from "../../core/permissions/schema";
import { entityReaders } from "../../core/permissions/visibility";
import { RepositoryContext, type PermissionLevel } from "../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { recordActivities, recordActivity } from "../activity/activity";
import { messagingConversations } from "../messaging/schema";
import { changeResourceAccess } from "../notifications/access-changes";
import { objectVariantCatalogs } from "../objects/variants/schema";
import { workHint } from "../realtime/routing";
import { liveProjectTasks } from "../tasks/access";
import { taskConfigurations } from "../tasks/configuration";
import type { TaskConfigurationMetadata } from "../tasks/contracts";
import { assignmentCounts, resolveRevokedAssignments } from "../tasks/lifecycle/assignment";
import { namedTaskLinkRows, projectTaskLinkRows, toLinkView } from "../tasks/links";
import { taskObject, taskScalars } from "../tasks/object";
import { firstTaskExportPage } from "../tasks/queries/export-query";
import { taskHeader, taskHeaderOn, type TaskRow } from "../tasks/record";
import { workspaceTasks } from "../tasks/tasks.schema";
import { requireUnarchived } from "./archive";
import { changeTaskLabels, initialTaskLabels } from "./labels";
import { deleteArchivedProject, setProjectArchived } from "./lifecycle";
import { projectObject, projectProjection } from "./object";
import { queryProjects, taskDestinations } from "./queries";
import { projectHeader, projectHeaderOn } from "./record";
import { type projects, workspaceProjects } from "./schema";
import {
  readProjectTaskConfiguration,
  publishProjectTaskConfiguration,
} from "./task-configuration";
import {
  and,
  count,
  desc,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
  type SQL,
  type SQLWrapper,
} from "drizzle-orm";
import { alias, type PgSelect, type SelectedFields } from "drizzle-orm/pg-core";

/** A task as the project lists it. */
export type ProjectTaskItem = Pick<
  TaskRow,
  | "entityId"
  | "parentTaskEntityId"
  | "title"
  | "status"
  | "priority"
  | "assigneeActorEntityId"
  | "dueDate"
> & {
  labelIds?: string[];
  discussionConversationId?: string;
  archivedAt?: string;
  archivedByActorEntityId?: string;
};

/** An archived task that an open subtask names as its parent. */
export interface ArchivedParent {
  entityId: string;
  title: string;
  archivedAt: string;
}

const archivedPageSize = 50;
type ProjectChanges = Partial<Pick<typeof projects.$inferInsert, "image" | "description">>;
const archivedCursor = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)\|([0-9a-f-]{36})$/;

export function projectRepository(context: RepositoryContext) {
  const tasks = workspaceTasks(context.scope.organizationId);
  const projects = workspaceProjects(context.scope.organizationId);
  const { db, scope } = context;
  const definition = projectObject(scope.organizationId);
  const projectRecord = projectProjection(scope.organizationId);
  const name = joinedActorName();
  const organizationMember = and(
    eq(member.userId, user.id),
    eq(member.organizationId, scope.organizationId),
  );
  const image = sql<string | null>`case when ${actors.type} = 'agent' then null
    else case when ${member.id} is not null then ${user.image} end end`;
  const avatar = joinedActorAvatar();
  const provider = joinedActorProvider();
  const projectWhere = (id: string) =>
    and(eq(projects.organizationId, scope.organizationId), eq(projects.entityId, id));
  const taskConfigurationProbe = {
    hasTaskConfiguration: sql<boolean>`${projects.taskConfigurationRevision} > 0
      OR EXISTS (SELECT 1 FROM ${objectVariantCatalogs}
        WHERE ${objectVariantCatalogs.organizationId} = ${scope.organizationId}
          AND ${objectVariantCatalogs.objectKey} = 'task'
          AND ${objectVariantCatalogs.scopeId} = ${projects.entityId})
      OR EXISTS (SELECT 1 FROM ${objectExtensionSchemas}
        WHERE ${objectExtensionSchemas.organizationId} = ${scope.organizationId}
          AND ${objectExtensionSchemas.objectKey} = 'task')`,
  };
  function selectWithLevel<T extends SelectedFields>(entityId: string, fields: T) {
    const level = sql<PermissionLevel | null>`${context.accessLevel(projects.entityId)}`;
    return db
      .select({ ...fields, project: projectRecord, level })
      .from(projects)
      .innerJoin(projectHeader, projectHeaderOn(projects))
      .where(and(projectWhere(entityId), sql`${level} IS NOT NULL`));
  }
  async function readProject(ctx: RepositoryContext, entityId: string) {
    const [project] = await ctx.db
      .select(projectRecord)
      .from(projects)
      .innerJoin(projectHeader, projectHeaderOn(projects))
      .where(projectWhere(entityId));
    if (!project) throw new AccessDeniedError();
    return project;
  }
  async function get(entityId: string) {
    const [row] = await selectWithLevel(entityId, {});
    if (!row) return context.deny(entityId, "view", { type: "project" });
    return row.project;
  }
  function jsonObject(fields: Record<string, SQLWrapper>) {
    return sql.join(
      Object.entries(fields).map(([key, value]) => sql`${sql.raw(`'${key}'`)}, ${value}`),
      sql`, `,
    );
  }
  function members(projectEntityId: string) {
    return db
      .select({
        items: sql<
          {
            actorEntityId: string;
            name: string;
            image: string | null;
            avatar: string | null;
            provider: ExternalProvider | null;
            type: ActorType;
            level: PermissionLevel;
          }[]
        >`coalesce(json_agg(json_build_object(${jsonObject({
          actorEntityId: actors.entityId,
          name,
          image,
          avatar,
          provider,
          type: actors.type,
          level: entityGrants.level,
        })}) ORDER BY ${name}, ${actors.entityId}), '[]'::json)`,
      })
      .from(entityGrants)
      .innerJoin(
        actors,
        and(
          eq(actors.organizationId, entityGrants.organizationId),
          eq(actors.entityId, entityGrants.actorEntityId),
        ),
      )
      .leftJoin(user, eq(user.id, actors.userId))
      .leftJoin(userAgents, eq(userAgents.id, actors.userAgentId))
      .leftJoin(member, organizationMember)
      .where(
        and(
          eq(entityGrants.organizationId, scope.organizationId),
          eq(entityGrants.entityId, projectEntityId),
        ),
      );
  }
  function availableActors(projectEntityId: string) {
    const listed = and(activeActorCondition(), visibleActorCondition(scope));
    const assignable = and(
      listed,
      or(
        eq(actors.type, "human"),
        sql`${permissionActorEntityId({ organizationId: scope.organizationId, actorEntityId: actors.entityId })} = ${scope.actorEntityId}::uuid`,
      ),
      sql`${permissionActorEntityId({ organizationId: scope.organizationId, actorEntityId: actors.entityId })} IN (${entityReaders(scope.organizationId, projectEntityId)})`,
    );
    const assignedAgents = db
      .select({ id: taskHeader.responsibleActorEntityId })
      .from(tasks)
      .innerJoin(taskHeader, taskHeaderOn(tasks))
      .where(liveProjectTasks(tasks, scope, projectEntityId));
    return db
      .select({
        items: sql<
          {
            entityId: string;
            name: string;
            image: string | null;
            avatar: string | null;
            provider: ExternalProvider | null;
            type: ActorType;
            assignable: boolean;
            email: string | null;
          }[]
        >`coalesce(json_agg(json_build_object(${jsonObject({
          entityId: actors.entityId,
          name,
          image,
          avatar,
          provider,
          type: actors.type,
          assignable: sql`coalesce(${assignable}, false)`,
          email: sql`case when ${actors.type} = 'human' and ${member.id} is not null then ${user.email} end`,
        })}) ORDER BY ${name}, ${actors.entityId}), '[]'::json)`,
      })
      .from(actors)
      .innerJoin(entities, eq(entities.entityId, actors.entityId))
      .leftJoin(user, eq(user.id, actors.userId))
      .leftJoin(userAgents, eq(userAgents.id, actors.userAgentId))
      .leftJoin(member, organizationMember)
      .where(
        and(
          eq(actors.organizationId, scope.organizationId),
          isNull(entities.deletedAt),
          or(listed, and(eq(actors.type, "agent"), inArray(actors.entityId, assignedAgents))),
        ),
      );
  }
  /**
   * A project task without its description, which loads with that task alone. The item leaves
   * out its project, which the reader names, and the optional fields it lacks.
   */
  const { priority, dueDate } = taskScalars(scope.organizationId);
  const taskItem = sql<ProjectTaskItem>`(jsonb_build_object(${jsonObject({
    entityId: tasks.entityId,
    parentTaskEntityId: tasks.parentTaskEntityId,
    ...objectProjection(taskObject(scope.organizationId), [
      "title",
      "status",
      "assigneeActorEntityId",
    ]),
    priority,
    dueDate,
  })}) || jsonb_strip_nulls(jsonb_build_object(${jsonObject({
    labelIds: sql`case when cardinality(${tasks.labelIds}) > 0 then ${tasks.labelIds} end`,
    discussionConversationId: messagingConversations.id,
    archivedAt: taskHeader.archivedAt,
    archivedByActorEntityId: taskHeader.archivedByActorEntityId,
  })})))`;
  /** Joins what a task item reads to a select from `tasks`, and keeps the project's live tasks. */
  function taskItems<T extends PgSelect>(
    query: T,
    projectEntityId: string,
    where: SQL | undefined,
  ) {
    return query
      .innerJoin(taskHeader, taskHeaderOn(tasks))
      .leftJoin(
        messagingConversations,
        and(
          eq(messagingConversations.organizationId, tasks.organizationId),
          eq(messagingConversations.subjectEntityId, tasks.entityId),
        ),
      )
      .where(and(liveProjectTasks(tasks, scope, projectEntityId), where));
  }
  /** The tasks that `where` selects, in ID order. */
  function projectTasks(projectEntityId: string, where: SQL | undefined) {
    return taskItems(
      db
        .select({
          items: sql<
            ProjectTaskItem[]
          >`coalesce(jsonb_agg(${taskItem} ORDER BY ${tasks.entityId}), '[]'::jsonb)`,
        })
        .from(tasks)
        .$dynamic(),
      projectEntityId,
      where,
    );
  }
  /** How many tasks of the project are archived, without reading them. */
  function archivedCount(projectEntityId: string) {
    const archived = db
      .select({ total: count() })
      .from(tasks)
      .innerJoin(taskHeader, taskHeaderOn(tasks))
      .where(
        and(liveProjectTasks(tasks, scope, projectEntityId), isNotNull(taskHeader.archivedAt)),
      );
    return sql<number>`(${archived})`.mapWith(Number);
  }
  /** Each archived task with an open subtask, so the subtask can name its parent. */
  function archivedParents(projectEntityId: string) {
    const child = alias(tasks, "open_child");
    const childHeader = alias(entities, "open_child_header");
    return db
      .select({
        items: sql<
          ArchivedParent[]
        >`coalesce(jsonb_agg(jsonb_build_object('entityId', ${tasks.entityId}, 'title', ${taskHeader.title}, 'archivedAt', ${taskHeader.archivedAt}) ORDER BY ${tasks.entityId}), '[]'::jsonb)`,
      })
      .from(tasks)
      .innerJoin(taskHeader, taskHeaderOn(tasks))
      .where(
        and(
          liveProjectTasks(tasks, scope, projectEntityId),
          isNotNull(taskHeader.archivedAt),
          exists(
            db
              .select({ id: child.entityId })
              .from(child)
              .innerJoin(
                childHeader,
                and(
                  eq(childHeader.organizationId, child.organizationId),
                  eq(childHeader.entityId, child.entityId),
                ),
              )
              .where(
                and(
                  eq(child.organizationId, tasks.organizationId),
                  eq(child.projectEntityId, tasks.projectEntityId),
                  eq(child.parentTaskEntityId, tasks.entityId),
                  isNull(childHeader.deletedAt),
                  isNull(childHeader.archivedAt),
                ),
              ),
          ),
        ),
      );
  }
  function scalar<T>(query: SQLWrapper & PromiseLike<{ items: T }[]>) {
    return sql<T>`(${query})`;
  }
  function configuredTasks(
    projectEntityId: string,
    items: ProjectTaskItem[],
    configured: boolean,
  ): Promise<(ProjectTaskItem & Partial<TaskConfigurationMetadata>)[]> {
    if (!configured) return Promise.resolve(items);
    return taskConfigurations(
      context,
      items.map((task) => ({ ...task, projectEntityId })),
    );
  }
  const withPictures = <T extends { image: string | null }>(rows: T[]) =>
    rows.map((row) => {
      const parsed = managedPicture.safeParse(row.image);
      return { ...row, image: parsed.success ? parsed.data : null };
    });
  function setArchived(entityId: string, archived: boolean) {
    return context.transaction(async (ctx) => {
      await ctx.requireStructuralAccess(entityId, "owner", { type: "project" });
      await setProjectArchived(ctx, entityId, archived);
    });
  }
  async function writeProject(ctx: RepositoryContext, entityId: string, change: ProjectChanges) {
    const [project] = await ctx.db
      .update(projects)
      .set(change)
      .where(projectWhere(entityId))
      .returning();
    if (!project) throw new AccessDeniedError();
    await ctx.updateHeader(entityId, {});
    ctx.effects.hint(workHint(scope.organizationId, entityId));
    return readProject(ctx, entityId);
  }
  /** Changes an unarchived project's fields and header, then reads it back. */
  function editProject(entityId: string, change: ProjectChanges) {
    return context.transaction(async (ctx) => {
      await ctx.requireAccess(entityId, "edit");
      await requireUnarchived(ctx, [entityId]);
      return writeProject(ctx, entityId, change);
    });
  }
  async function listedActors(projectEntityId: string) {
    const [row] = await selectWithLevel(projectEntityId, {
      actors: scalar(availableActors(projectEntityId)),
    });
    if (!row) return context.deny(projectEntityId, "view", { type: "project" });
    return withPictures(row.actors);
  }
  return {
    get,
    taskConfiguration: (projectEntityId: string) =>
      readProjectTaskConfiguration(context, projectEntityId),
    publishTaskConfiguration: (projectEntityId: string, input: PublishProjectTaskConfiguration) =>
      publishProjectTaskConfiguration(context, projectEntityId, input),
    /** get, with the caller's level, members and live task counts by status in one statement. */
    async getWithTaskCounts(entityId: string) {
      const counts = db
        .select({ status: tasks.status, total: count().as("total") })
        .from(tasks)
        .innerJoin(taskHeader, taskHeaderOn(tasks))
        .where(and(liveProjectTasks(tasks, scope, entityId), isNull(taskHeader.archivedAt)))
        .groupBy(tasks.status)
        .as("project_task_counts");
      const [row] = await selectWithLevel(entityId, {
        taskCounts: scalar(
          db
            .select({
              items: sql<
                { status: TaskStatus; total: number }[]
              >`coalesce(json_agg(json_build_object(${jsonObject({
                status: counts.status,
                total: counts.total,
              })})), '[]'::json)`,
            })
            .from(counts),
        ),
        members: scalar(members(entityId)),
      });
      if (!row) return context.deny(entityId, "view", { type: "project" });
      return {
        project: row.project,
        level: row.level!,
        members: row.members,
        taskCounts: row.taskCounts,
      };
    },
    async exportStart(entityId: string) {
      const [row] = await selectWithLevel(entityId, {
        firstPage: firstTaskExportPage(context, entityId),
      });
      if (!row) return context.deny(entityId, "view", { type: "project" });
      return { project: row.project, firstPage: row.firstPage };
    },
    /** Makes the project and its tasks read-only. Requires project ownership. */
    archive: (entityId: string) => setArchived(entityId, true),
    restore: (entityId: string) => setArchived(entityId, false),
    /** Deletes an archived project. Archive it first. */
    async delete(entityId: string) {
      return context.transaction(async (ctx) => {
        await ctx.requireStructuralAccess(entityId, "owner", { type: "project" });
        await deleteArchivedProject(ctx, entityId);
      });
    },
    share(entityId: string, actorEntityId: string, level: PermissionLevel) {
      return context.transaction(async (ctx) => {
        const access = await ctx.requireStructuralAccess(entityId, "owner", { type: "project" });
        await requireUnarchived(ctx, [entityId]);
        await changeResourceAccess(ctx, access, { actorEntityId, level });
      });
    },
    async previewRevocation(entityId: string, actorEntityId: string) {
      const access = await context.requireAccess(entityId, "owner", { type: "project" });
      requireOpenAccess(access);
      const remainingLevel = await accessWithoutGrant(context, access, actorEntityId);
      const counts = remainingLevel
        ? { assignedTasks: 0, archivedTasks: 0 }
        : await assignmentCounts(context, entityId, actorEntityId);
      return { accessVersion: access.entity.accessVersion, remainingLevel, ...counts };
    },
    async revoke(
      entityId: string,
      actorEntityId: string,
      options: {
        expectedAccessVersion?: number;
        expectedArchivedTasks?: number;
        unassignTasks?: true;
      } = {},
    ) {
      return context.transaction(async (ctx) => {
        const access = await ctx.requireStructuralAccess(entityId, "owner", { type: "project" });
        requireOpenAccess(access);
        if (
          (options.unassignTasks || options.expectedAccessVersion !== undefined) &&
          options.expectedAccessVersion !== access.entity.accessVersion
        )
          throw new ConflictError("Project access or assignments changed. Review access again.");
        const removed = await changeResourceAccess(ctx, access, { actorEntityId });
        if (!removed || (await ctx.actorCanAccess(actorEntityId, entityId, "view"))) return;
        await resolveRevokedAssignments(
          ctx,
          entityId,
          actorEntityId,
          options.unassignTasks === true ? (options.expectedArchivedTasks ?? 0) : undefined,
        );
      });
    },
    async getPicture(entityId: string, minimum: ReadWriteLevel = "view") {
      const [row] = await db
        .select({ image: projects.image })
        .from(projects)
        .where(
          and(projectWhere(entityId), context.readable(projects.entityId, minimum, "project")),
        );
      if (!row) return context.deny(entityId, minimum, { type: "project" });
      return row.image;
    },
    async setPicture(entityId: string, image: string | null) {
      const parsed = projectIcon.safeParse(image);
      if (
        !parsed.success ||
        (image !== null && !image.startsWith(`${profilePicturePath("project-icon", entityId)}?v=`))
      )
        throw new ValidationError("Use an uploaded icon for this project.");
      return editProject(entityId, { image });
    },
    /** Actors the caller may assign in this project, under the same policy as getDetail. */
    async assignableActors(projectEntityId: string) {
      return (await listedActors(projectEntityId)).filter((row) => row.assignable);
    },
    /** The workspace's actors as this project lists them, each marked assignable or not. */
    listedActors,
    /** The opened task's local neighborhood, without the project's task/member collections. */
    async getTaskInspector(projectEntityId: string, taskEntityId: string) {
      const opened = alias(tasks, "inspector_task");
      const selected = db
        .select({ parentTaskEntityId: opened.parentTaskEntityId })
        .from(opened)
        .where(
          and(
            eq(opened.organizationId, scope.organizationId),
            eq(opened.projectEntityId, projectEntityId),
            eq(opened.entityId, taskEntityId),
            context.readable(opened.entityId, "view", "task"),
          ),
        );
      const [row] = await selectWithLevel(projectEntityId, {
        ...taskConfigurationProbe,
        actors: scalar(availableActors(projectEntityId)),
        tasks: scalar(
          projectTasks(
            projectEntityId,
            or(
              eq(tasks.entityId, taskEntityId),
              and(eq(tasks.parentTaskEntityId, taskEntityId), isNull(taskHeader.archivedAt)),
              inArray(tasks.entityId, selected),
            ),
          ),
        ),
        links: namedTaskLinkRows(context, projectEntityId, [taskEntityId]),
      });
      if (!row) return context.deny(projectEntityId, "view", { type: "project" });
      if (!row.tasks.some((task) => task.entityId === taskEntityId))
        return context.deny(taskEntityId, "view", { type: "task" });
      return {
        project: row.project,
        level: row.level!,
        currentActorEntityId: scope.actorEntityId,
        actors: withPictures(row.actors),
        tasks: await configuredTasks(projectEntityId, row.tasks, row.hasTaskConfiguration),
        links: row.links.map((link) => compactProjectLink(toLinkView(link), projectEntityId)),
      };
    },
    async getDetail(projectEntityId: string) {
      const [row] = await selectWithLevel(projectEntityId, {
        ...taskConfigurationProbe,
        members: scalar(members(projectEntityId)),
        actors: scalar(availableActors(projectEntityId)),
        tasks: scalar(projectTasks(projectEntityId, isNull(taskHeader.archivedAt))),
        archivedParents: scalar(archivedParents(projectEntityId)),
        archivedCount: archivedCount(projectEntityId),
        links: projectTaskLinkRows(context, projectEntityId),
      });
      if (!row) return context.deny(projectEntityId, "view", { type: "project" });
      return {
        project: row.project,
        level: row.level!,
        currentActorEntityId: scope.actorEntityId,
        members: withPictures(row.members),
        actors: withPictures(row.actors),
        tasks: await configuredTasks(projectEntityId, row.tasks, row.hasTaskConfiguration),
        archivedParents: row.archivedParents,
        archivedCount: row.archivedCount,
        links: row.links.map((link) => compactProjectLink(toLinkView(link), projectEntityId)),
      };
    },
    /**
     * The named tasks of the project, archived or not, and every link that touches them: what a
     * change to those tasks can change in the project detail. A task that is not in the project
     * any more is left out.
     */
    async getTasks(projectEntityId: string, taskEntityIds: string[]) {
      const ids = [...new Set(taskEntityIds)];
      if (!ids.length) {
        await context.requireAccess(projectEntityId, "view", { type: "project" });
        return { tasks: [], links: [] };
      }
      const named = inArray(tasks.entityId, ids);
      const [row] = await selectWithLevel(projectEntityId, {
        ...taskConfigurationProbe,
        tasks: scalar(projectTasks(projectEntityId, named)),
        links: namedTaskLinkRows(context, projectEntityId, ids),
      });
      if (!row) return context.deny(projectEntityId, "view", { type: "project" });
      return {
        tasks: await configuredTasks(projectEntityId, row.tasks, row.hasTaskConfiguration),
        links: row.links.map((link) => compactProjectLink(toLinkView(link), projectEntityId)),
      };
    },
    /** The project's archived tasks, most recently archived first, a page at a time. */
    async archivedTasks(projectEntityId: string, cursor?: string) {
      let before: RegExpExecArray | null = null;
      if (cursor !== undefined) {
        before = archivedCursor.exec(cursor);
        if (!before) throw new ValidationError("Invalid cursor.");
      }
      const [project] = await selectWithLevel(projectEntityId, taskConfigurationProbe);
      if (!project) return context.deny(projectEntityId, "view", { type: "project" });
      const rows = await taskItems(
        db
          .select({
            item: taskItem,
            cursor: sql<string>`to_char(${taskHeader.archivedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
          })
          .from(tasks)
          .$dynamic(),
        projectEntityId,
        and(
          isNotNull(taskHeader.archivedAt),
          before
            ? sql`(${taskHeader.archivedAt}, ${tasks.entityId}) < (${before[1]}::timestamptz, ${before[2]}::uuid)`
            : undefined,
        ),
      )
        .orderBy(desc(taskHeader.archivedAt), desc(tasks.entityId))
        .limit(archivedPageSize + 1);
      const page = rows.slice(0, archivedPageSize);
      const last = rows.length > archivedPageSize ? page.at(-1) : undefined;
      return {
        items: await configuredTasks(
          projectEntityId,
          page.map((row) => row.item),
          project.hasTaskConfiguration,
        ),
        nextCursor: last ? `${last.cursor}|${last.item.entityId}` : null,
      };
    },
    async create(input: {
      audience?: ProjectAudience;
      name: string;
      description?: string;
      taskLabels?: Omit<ProjectLabel, "id">[];
    }) {
      const fields = normalizeObjectPatch(definition, {
        name: input.name,
        description: input.description ?? "",
      });
      const name = fields.name!;
      const taskLabels = initialTaskLabels(input.taskLabels);
      return context.transaction(async (ctx) => {
        const tx = ctx.db;
        const audience = input.audience ?? "private";
        const entity = await ctx.createEntity("project", {
          title: name,
          workspaceLevel: projectWorkspaceLevel[audience],
        });
        const [inserted] = await tx
          .insert(projects)
          .values({
            entityId: entity.entityId,
            organizationId: scope.organizationId,
            description: fields.description!,
            taskLabels,
          })
          .returning({
            entityId: projects.entityId,
            organizationId: projects.organizationId,
            entityType: projects.entityType,
            description: projects.description,
            writable:
              input.description === undefined
                ? sql`true`
                : fieldActive(scope.organizationId, "project", "description"),
            image: projects.image,
            taskLabels: projects.taskLabels,
          });
        const { writable, ...project } = inserted!;
        if (!writable) throw new ConflictError("The project description is retired.");
        await recordActivity(ctx, { entityId: entity.entityId, action: "created" }, entity);
        ctx.effects.hint(workHint(scope.organizationId, entity.entityId));
        return { ...project, name, audience, archivedAt: null, archivedByActorEntityId: null };
      });
    },
    /** Active projects unless `archived` asks for archived ones or all. */
    async taskDestinations() {
      return taskDestinations(context);
    },
    async list(archived: RecordArchiveState = "active") {
      return queryProjects(context, {}, archived);
    },
    async update(
      entityId: string,
      input: { name?: string; description?: string; taskLabelChanges?: TaskLabelChanges },
    ) {
      return context.transaction(async (ctx) => {
        const access = input.taskLabelChanges
          ? await ctx.requireStructuralAccess(entityId, "edit", { type: "project" })
          : await ctx.requireAccess(entityId, "edit", { type: "project" });
        await requireUnarchived(ctx, [entityId]);
        const before = await readProject(ctx, entityId);
        const taskLabels = input.taskLabelChanges
          ? await changeTaskLabels(ctx, access, input.taskLabelChanges, before.taskLabels)
          : before.taskLabels;
        const plan = prepareObjectPatch(
          definition,
          { name: before.name, description: before.description },
          { name: input.name, description: input.description },
        );
        if (plan.partitions.has("project")) {
          const [updated] = await ctx.db
            .update(projects)
            .set({ description: plan.normalized.description })
            .where(
              and(
                projectWhere(entityId),
                fieldActive(scope.organizationId, "project", "description"),
              ),
            )
            .returning({ id: projects.entityId });
          if (!updated) throw new ConflictError("The project description is unavailable.");
        } else if (input.description !== undefined) {
          await requireActiveFields(ctx, "project", { description: input.description });
        }
        if (!plan.changes.length) return { ...before, taskLabels };
        if (plan.partitions.has("header"))
          await ctx.updateHeader(entityId, { title: plan.normalized.name });
        else await ctx.touch(entityId);
        ctx.effects.hint(workHint(scope.organizationId, entityId));
        await recordActivities(
          ctx,
          [
            {
              entityId,
              action: "updated",
              changedFields: plan.changes.flatMap(({ fieldId }) =>
                fieldId === "name" || fieldId === "description" ? [fieldId] : [],
              ),
              objectChanges: objectChanges(
                definition,
                { name: before.name, description: before.description },
                plan.normalized,
              ),
              objectOnly: true,
            },
          ],
          [access],
          () => [],
        );
        return { ...before, ...plan.normalized, taskLabels };
      });
    },
  };
}
