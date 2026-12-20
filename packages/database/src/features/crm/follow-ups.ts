import type { ScalarExtensionWrite } from "@substrate/contracts/agent-tools/tools";
import type { CrmWrite } from "@substrate/contracts/crm/input";
import type { VariantWrite } from "@substrate/contracts/objects/variants";

import { requireAppsEnabled } from "../../core/apps/access";
import { requireUnarchived } from "../../core/entities/archive";
import { createdFromLink, recordCreatedFrom } from "../../core/links/repository";
import { entityLinks } from "../../core/links/schema";
import type { RepositoryContext } from "../../core/repository-context";
import { previousRequest, recordRequest, requestFingerprint } from "../../core/requests/once";
import { ValidationError } from "../../errors";
import { recordActivity } from "../activity/activity";
import { taskHeader, taskHeaderOn } from "../tasks/record";
import { taskRepository } from "../tasks/repository";
import { tasks } from "../tasks/tasks.schema";
import { and, asc, eq, notInArray } from "drizzle-orm";

type Input = Extract<CrmWrite, { action: "createFollowUp" }>;
export async function createFollowUp(
  context: RepositoryContext,
  input: Omit<Input, "action" | "organizationId" | "consentToTaskAudience"> & {
    consentToTaskAudience: boolean;
    variant?: VariantWrite;
    variantExtensions?: ScalarExtensionWrite;
  },
) {
  if (input.consentToTaskAudience !== true)
    throw new ValidationError("Confirm publication to the project's readers.");
  return context.transaction(async (ctx) => {
    await requireAppsEnabled(ctx, ["crm", "tasks"]);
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
    const previous = await previousRequest(ctx, "crm_follow_up", input.requestId, fingerprint);
    const { entity } = await ctx.requireAccess(input.entityId, "edit");
    if (!["contact", "company", "deal", "contact_interaction"].includes(entity.entityType))
      throw new ValidationError(
        "A follow-up's source must be a contact, company, deal or interaction. Use sourceMessageId for a message, or link_records for any other record.",
      );
    if (previous) return taskRepository(ctx).get(previous);
    requireUnarchived(entity, "Restore the CRM record first.");
    const task = await taskRepository(ctx).create(input);
    await recordRequest(ctx, "crm_follow_up", input.requestId, task.entityId);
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
  await requireAppsEnabled(context, ["crm", "tasks"]);
  await context.requireAccess(entityId, "view");
  const rows = await context.db
    .select({
      entityId: tasks.entityId,
      projectEntityId: tasks.projectEntityId,
      title: taskHeader.title,
      status: tasks.status,
      dueDate: tasks.dueDate,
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
    .innerJoin(taskHeader, taskHeaderOn)
    .where(
      and(
        eq(entityLinks.organizationId, context.scope.organizationId),
        context.readable(tasks.entityId),
        notInArray(tasks.status, ["completed", "canceled"]),
      ),
    )
    .orderBy(asc(tasks.dueDate), asc(tasks.entityId))
    .limit(100);
  return {
    tasks: rows,
    nextAction: rows.find((row) => row.dueDate !== null) ?? null,
    scope: "readable linked open tasks; dueDate is date-only" as const,
  };
}
