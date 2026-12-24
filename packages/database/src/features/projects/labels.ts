import {
  newProjectLabel,
  projectLabels,
  taskLabelChanges,
  taskLabelIds,
  type ProjectLabel,
  type TaskLabelChanges,
} from "@substrate/contracts/tasks/labels";

import { entities } from "../../core/entities/schema";
import type { AuthorizedAccess, RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../errors";
import { recordActivities, recordActivity } from "../activity/activity";
import { workHint } from "../realtime/routing";
import { claimProjectChange } from "../tasks/access";
import { workspaceTasks } from "../tasks/tasks.schema";
import { workspaceProjects } from "./schema";
import { and, eq, exists, isNull, sql } from "drizzle-orm";
import { z } from "zod";

export function appliedTaskLabels(organizationId: string) {
  const tasks = workspaceTasks(organizationId);
  const projects = workspaceProjects(organizationId);
  return sql<ProjectLabel[]>`(
  SELECT coalesce(jsonb_agg(label ORDER BY label->>'id'), '[]'::jsonb)
  FROM ${projects}, jsonb_array_elements(${projects.taskLabels}) AS label
  WHERE ${projects.organizationId} = ${tasks.organizationId}
    AND ${projects.entityId} = ${tasks.projectEntityId}
    AND (label->>'id')::uuid = ANY(${tasks.labelIds})
)`;
}

function parse<T>(schema: z.ZodType<T>, input: T): T {
  const result = schema.safeParse(input);
  if (!result.success)
    throw new ValidationError(result.error.issues.map((issue) => issue.message).join(" "));
  return result.data;
}

function validateCatalog(labels: ProjectLabel[]) {
  parse(projectLabels, labels);
  const names = labels.map((label) => label.name.toLowerCase());
  if (new Set(names).size !== names.length)
    throw new ValidationError("Label names must be unique within the project.");
  return labels;
}

export function initialTaskLabels(input: z.input<typeof newProjectLabel>[] = []) {
  return validateCatalog(
    parse(z.array(newProjectLabel).max(100), input).map((label) => ({
      ...label,
      id: crypto.randomUUID(),
    })),
  );
}

async function readCatalog(ctx: RepositoryContext, projectId: string) {
  const projects = workspaceProjects(ctx.scope.organizationId);
  const [project] = await ctx.db
    .select({ labels: projects.taskLabels })
    .from(projects)
    .where(
      and(eq(projects.organizationId, ctx.scope.organizationId), eq(projects.entityId, projectId)),
    );
  if (!project) throw new AccessDeniedError();
  return project.labels;
}

export async function requireTaskLabels(
  ctx: RepositoryContext,
  projectId: string,
  input: string[],
) {
  const ids = parse(taskLabelIds, input);
  // Catalog edits and task selections share the project write claim. Read after claiming.
  await claimProjectChange(ctx, projectId);
  const labels = await readCatalog(ctx, projectId);
  if (ids.some((id) => !labels.some((label) => label.id === id)))
    throw new ValidationError(
      "Select label IDs from the destination project's taskLabels. Read the project to see its labels.",
    );
}

export async function changeTaskLabels(
  ctx: RepositoryContext,
  project: AuthorizedAccess<"edit">,
  input: TaskLabelChanges,
  current: ProjectLabel[],
) {
  const projects = workspaceProjects(ctx.scope.organizationId);
  const projectId = project.entity.entityId;
  const changes = parse(taskLabelChanges, input);
  const changedIds = [
    ...(changes.update ?? []).map((label) => label.id),
    ...(changes.remove ?? []),
  ];
  if (new Set(changedIds).size !== changedIds.length)
    throw new ValidationError(
      "Change each label only once; do not update and remove the same label.",
    );
  if (changedIds.some((id) => !current.some((label) => label.id === id)))
    throw new ValidationError(
      "The label no longer exists in this project. Read the project's taskLabels and try again.",
    );
  const removed = changes.remove ?? [];
  const next = validateCatalog([
    ...current.flatMap((label) =>
      removed.includes(label.id)
        ? []
        : [
            {
              ...label,
              ...changes.update?.find((change) => change.id === label.id),
            },
          ],
    ),
    ...initialTaskLabels(changes.add),
  ]);
  if (JSON.stringify(next) === JSON.stringify(current)) return current;
  await ctx.db
    .update(projects)
    .set({ taskLabels: next })
    .where(
      and(eq(projects.organizationId, ctx.scope.organizationId), eq(projects.entityId, projectId)),
    );
  if (removed.length) {
    const removedIds = sql`ARRAY[${sql.join(
      removed.map((id) => sql`${id}::uuid`),
      sql`, `,
    )}]`;
    const tasks = workspaceTasks(ctx.scope.organizationId);
    const affected = await ctx.db
      .update(tasks)
      .set({
        labelIds: sql`ARRAY(SELECT label_id FROM unnest(${tasks.labelIds}) AS label_id WHERE NOT (label_id = ANY(${removedIds})))`,
      })
      .where(
        and(
          eq(tasks.organizationId, ctx.scope.organizationId),
          eq(tasks.projectEntityId, projectId),
          sql`${tasks.labelIds} && ${removedIds}`,
          exists(
            ctx.db
              .select({ id: entities.entityId })
              .from(entities)
              .where(
                and(
                  eq(entities.organizationId, tasks.organizationId),
                  eq(entities.entityId, tasks.entityId),
                  isNull(entities.deletedAt),
                ),
              ),
          ),
        ),
      )
      .returning({ entityId: tasks.entityId });
    if (affected.length) {
      await recordActivities(
        ctx,
        affected.map(({ entityId }) => ({ entityId, action: "labels_changed" })),
        affected.map(({ entityId }) => ({
          entityId,
          entityType: "task" as const,
          accessEntityId: projectId,
        })),
      );
      await ctx.touchAll(affected.map(({ entityId }) => entityId));
    }
  }
  await ctx.touch(projectId);
  await recordActivity(ctx, { entityId: projectId, action: "labels_changed" });
  ctx.effects.hint(workHint(ctx.scope.organizationId, projectId));
  return next;
}
