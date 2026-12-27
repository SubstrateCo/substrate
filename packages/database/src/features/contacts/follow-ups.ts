import type { ScalarExtensionWrite } from "@substrate/contracts/agent-tools/tools";
import { type ContactRecordWrite, contactRecordTypes } from "@substrate/contracts/contacts/records";
import type { VariantWrite } from "@substrate/contracts/objects/variants";

import { requireAppEnabled } from "../../core/apps/access";
import { requireUnarchived } from "../../core/entities/archive";
import { createdFromLink, recordCreatedFrom } from "../../core/links/repository";
import { entityLinks } from "../../core/links/schema";
import type { RepositoryContext } from "../../core/repository-context";
import { previousRequest, recordRequest, requestFingerprint } from "../../core/requests/once";
import { ValidationError } from "../../errors";
import { recordActivity } from "../activity/activity";
import { taskScalars } from "../tasks/object";
import { taskHeader, taskHeaderOn } from "../tasks/record";
import { taskRepository } from "../tasks/repository";
import { workspaceTasks } from "../tasks/tasks.schema";
import { and, asc, eq, notInArray } from "drizzle-orm";

export async function createFollowUp(
  context: RepositoryContext,
  input: Omit<ContactRecordWrite, "action" | "organizationId" | "consentToTaskAudience"> & {
    consentToTaskAudience: boolean;
    variant?: VariantWrite;
    variantExtensions?: ScalarExtensionWrite;
  },
) {
  if (input.consentToTaskAudience !== true)
    throw new ValidationError("Confirm publication to the project's readers.");
  return context.transaction(async (ctx) => {
    await requireAppEnabled(ctx, "tasks");
    const fingerprint = requestFingerprint({
      source: input.entityId,
      project: input.projectEntityId,
      title: input.title,
      description: input.description ?? "",
      dueDate: input.dueDate ?? null,
      assignee: input.assigneeActorEntityId ?? null,
      status: input.status ?? "not_started",
      priority: input.priority ?? "none",
      labelIds: input.labelIds,
      ...(input.variant !== undefined && { variant: input.variant }),
      ...(input.variantExtensions !== undefined && { variantExtensions: input.variantExtensions }),
    });
    const previous = await previousRequest(ctx, "contact_follow_up", input.requestId, fingerprint);
    const { entity } = await ctx.requireAccess(input.entityId, "edit");
    if (!Object.hasOwn(contactRecordTypes, entity.entityType))
      throw new ValidationError(
        "A follow-up's source must be a contact or company. Use sourceMessageId for a message, or update_record_links for any other record.",
      );
    if (previous) return taskRepository(ctx).get(previous);
    requireUnarchived(entity, "Restore the record first.");
    const task = await taskRepository(ctx).create(input);
    await recordRequest(ctx, "contact_follow_up", input.requestId, task.entityId);
    await recordCreatedFrom(ctx, task.entityId, input.entityId);
    await recordActivity(ctx, {
      entityId: input.entityId,
      action: "follow_up_created",
      relatedEntityId: task.entityId,
    });
    return task;
  });
}

export async function followUps(context: RepositoryContext, entityId: string) {
  await requireAppEnabled(context, "tasks");
  await context.requireAccess(entityId, "view");
  const tasks = workspaceTasks(context.scope.organizationId);
  const { dueDate } = taskScalars(context.scope.organizationId);
  const rows = await context.db
    .select({
      entityId: tasks.entityId,
      projectEntityId: tasks.projectEntityId,
      title: taskHeader.title,
      status: tasks.status,
      dueDate,
      assigneeActorEntityId: taskHeader.responsibleActorEntityId,
    })
    .from(entityLinks)
    .innerJoin(
      tasks,
      and(
        eq(tasks.organizationId, entityLinks.organizationId),
        createdFromLink(tasks.entityId, entityId),
      ),
    )
    .innerJoin(taskHeader, taskHeaderOn(tasks))
    .where(
      and(
        eq(entityLinks.organizationId, context.scope.organizationId),
        context.readable(tasks.entityId),
        notInArray(tasks.status, ["completed", "canceled"]),
      ),
    )
    .orderBy(asc(dueDate), asc(tasks.entityId))
    .limit(100);
  return {
    tasks: rows,
    nextAction: rows.find((row) => row.dueDate !== null) ?? null,
    scope: "readable linked open tasks; dueDate is date-only" as const,
  };
}
