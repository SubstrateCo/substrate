import type { PermissionLevel } from "@substrate/contracts/access/levels";
import { taskStatusLabels } from "@substrate/contracts/tasks";

import { requireUnarchived as requireUnarchivedRecord } from "../../core/entities/archive";
import { displayTitleOf } from "../../core/entities/header";
import type { AuthorizedAccess, RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError } from "../../errors";
import { requireUnarchived } from "../projects/archive";
import { archivedTaskMessage } from "../tasks/access";
import { tasks } from "../tasks/tasks.schema";
import { crmContextTargets, isCrmContextType } from "./crm/targets";
import { and, eq } from "drizzle-orm";

type Minimum = Exclude<PermissionLevel, "comment">;

export async function requireWork<Level extends Minimum = "view">(
  context: RepositoryContext,
  entityId: string,
  // SAFETY: Level defaults to "view", so the omitted argument is "view".
  minimum: Level = "view" as Level,
  access?: AuthorizedAccess<Level>,
) {
  const { entity, level } =
    access ?? (await context.requireAccess(entityId, minimum, { type: ["task", "project"] }));
  if (minimum !== "view" && (entity.entityType === "task" || entity.entityType === "project"))
    await requireUnarchived(context, [entityId]);
  if (minimum !== "view" && entity.entityType === "task")
    requireUnarchivedRecord(entity, archivedTaskMessage);
  if (entity.entityType === "task") {
    const [task] = await context.db
      .select()
      .from(tasks)
      .where(
        and(eq(tasks.organizationId, context.scope.organizationId), eq(tasks.entityId, entityId)),
      );
    if (!task) throw new AccessDeniedError();
    return {
      entityId,
      entityType: "task" as const,
      title: entity.title,
      projectEntityId: task.projectEntityId,
      accessEntityId: entity.accessEntityId,
      status: task.status,
      statusName: taskStatusLabels[task.status],
      level,
      updatedAt: entity.updatedAt,
    };
  }
  if (entity.entityType === "project") {
    return {
      entityId,
      entityType: "project" as const,
      title: entity.title,
      projectEntityId: entityId,
      accessEntityId: entity.accessEntityId,
      status: null,
      statusName: null,
      level,
      updatedAt: entity.updatedAt,
    };
  }
  throw new AccessDeniedError();
}

export async function requireContextTarget<Level extends Minimum = "view">(
  context: RepositoryContext,
  entityId: string,
  // SAFETY: Level defaults to "view", so the omitted argument is "view".
  minimum: Level = "view" as Level,
) {
  const access = await context.requireAccess(entityId, minimum);
  const { entity, level } = access;
  if (entity.entityType === "task" || entity.entityType === "project")
    return requireWork(context, entityId, minimum, access);
  const type = entity.entityType;
  if (type === "table" || type === "table_row") {
    return {
      entityId,
      entityType: type,
      title: displayTitleOf(entity),
      projectEntityId: null,
      contactEntityId: null,
      status: null,
      statusName: null,
      level,
      updatedAt: entity.updatedAt,
      accessEntityId: entity.accessEntityId,
    };
  }
  if (!isCrmContextType(type)) throw new AccessDeniedError();
  const { table, active } = crmContextTargets[type];
  const [record] = await context.db
    .select({ entityId: table.entityId })
    .from(table)
    .where(
      and(
        eq(table.organizationId, context.scope.organizationId),
        eq(table.entityId, entityId),
        minimum === "view" ? undefined : active,
      ),
    );
  if (!record) throw new AccessDeniedError();
  return {
    entityId,
    entityType: type,
    title: entity.title,
    projectEntityId: null,
    // An interaction can be with several contacts, so no one contact holds it.
    contactEntityId: null,
    status: null,
    statusName: null,
    level,
    updatedAt: entity.updatedAt,
    accessEntityId: entity.accessEntityId,
  };
}
