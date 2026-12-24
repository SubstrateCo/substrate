import type { TaskStatus } from "@substrate/contracts/tasks";

import { objectExtensionSchemas } from "../../core/objects/extensions/schema";
import { planVariant } from "../../core/objects/variants/rules";
import type { RepositoryContext } from "../../core/repository-context";
import { ValidationError } from "../../errors";
import { objectVariantCatalogs } from "../objects/variants/schema";
import { editableProject } from "../projects/queries";
import { projectHeader } from "../projects/record";
import { taskConfigurations } from "../tasks/configuration";
import type { TaskConfigurationMetadata } from "../tasks/contracts";
import { and, eq, inArray, sql } from "drizzle-orm";

type DueTask = { entityId: string; projectEntityId: string; status: TaskStatus };

function workflowCompletion({ variants, extensions }: TaskConfigurationMetadata) {
  const { selection: current, catalog, revision, availableStateIds } = variants;
  if (!current) return;
  const variant = catalog.variants.find((item) => item.id === current.variantId);
  const lifecycle = catalog.lifecycles.find((item) => item.id === variant?.lifecycleId);
  for (const state of lifecycle?.states ?? []) {
    if (
      state.category !== "completed" ||
      !availableStateIds.includes(state.id) ||
      state.id === current.stateId
    )
      continue;
    const write = {
      stateId: state.id,
      expectedRevision: revision,
      expectedVersion: current.version,
    };
    try {
      planVariant({
        catalog,
        revision,
        current,
        write,
        values: extensions.values,
        changedFieldIds: [],
        creating: false,
      });
      return { variant: write };
    } catch (error) {
      // A required value may be missing. The inspector can collect it before a transition.
      if (!(error instanceof ValidationError)) throw error;
    }
  }
}

// Only called for the authorized, open tasks assigned to this viewer by listDueTasks.
export async function taskCompletions(ctx: RepositoryContext, tasks: DueTask[]) {
  const completions = new Map<
    string,
    { status: "completed" } | NonNullable<ReturnType<typeof workflowCompletion>>
  >();
  if (!tasks.length) return completions;
  const projects = await ctx.db
    .select({ id: projectHeader.entityId, revision: objectVariantCatalogs.revision })
    .from(projectHeader)
    .leftJoin(
      objectVariantCatalogs,
      and(
        eq(objectVariantCatalogs.organizationId, ctx.scope.organizationId),
        eq(objectVariantCatalogs.objectKey, "task"),
        eq(objectVariantCatalogs.scopeId, projectHeader.entityId),
      ),
    )
    .where(
      and(
        editableProject(ctx),
        inArray(projectHeader.entityId, [...new Set(tasks.map((task) => task.projectEntityId))]),
        sql`NOT EXISTS (SELECT 1 FROM ${objectExtensionSchemas}
        WHERE ${objectExtensionSchemas.organizationId} = ${ctx.scope.organizationId}
          AND ${objectExtensionSchemas.objectKey} = 'task'
          AND 'status' = ANY(${objectExtensionSchemas.retiredFieldIds}))`,
      ),
    );
  const revisions = new Map(projects.map((project) => [project.id, project.revision]));
  const configured: DueTask[] = [];
  for (const task of tasks) {
    const revision = revisions.get(task.projectEntityId);
    if (revision === null) completions.set(task.entityId, { status: "completed" });
    else if (revision) configured.push(task);
  }
  for (const task of await taskConfigurations(ctx, configured)) {
    if (task.variants.revision !== revisions.get(task.projectEntityId)) continue;
    const completion = workflowCompletion(task);
    if (completion) completions.set(task.entityId, completion);
  }
  return completions;
}
