import { isScalarField } from "@substrate/contracts/objects/fields";
import type {
  VariantMetadata,
  VariantSelection,
  VariantWrite,
} from "@substrate/contracts/objects/variants";
import type { TaskStatus } from "@substrate/contracts/tasks";
import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { activeExtensionSchema } from "../../core/objects/extensions/definition";
import { workspaceValues } from "../../core/objects/storage/fields";
import { availableStateIds } from "../../core/objects/variants/rules";
import type { RepositoryContext } from "../../core/repository-context";
import { ConflictError, ValidationError } from "../../errors";
import { loadExtensionSchemas } from "../objects/extensions/catalog";
import { hiddenFieldIds } from "../objects/extensions/lookup-definitions";
import { scopedExtensionSchema } from "../objects/extensions/scope";
import { activeVariantCatalog } from "../objects/variants/catalog";
import { objectVariantCatalogs, objectVariantRecords } from "../objects/variants/schema";
import type { TaskConfigurationMetadata } from "./contracts";
import { workspaceTasks } from "./tasks.schema";
import { and, eq, inArray, sql } from "drizzle-orm";
import { isDeepStrictEqual } from "node:util";

export function nativeTaskSelection(projectEntityId: string, status: TaskStatus): VariantSelection {
  const { catalog } = standardTaskConfiguration(projectEntityId);
  return {
    variantId: catalog.defaultVariantId!,
    stateId: catalog.lifecycles[0]!.states.find((state) => state.category === status)!.id,
    revision: 0,
    version: 0,
  };
}

export function nativeTaskStatus(
  projectEntityId: string,
  current: TaskStatus,
  write: VariantWrite,
) {
  const { catalog } = standardTaskConfiguration(projectEntityId);
  if (write.variantId !== undefined && write.variantId !== catalog.defaultVariantId)
    throw new ValidationError("Unknown task variant.");
  if (write.expectedRevision !== 0 || write.expectedVersion !== 0)
    throw new ConflictError("Variant metadata changed. Reload before writing.");
  const state =
    write.stateId === undefined
      ? catalog.lifecycles[0]!.states.find((state) => state.category === current)
      : catalog.lifecycles[0]!.states.find((state) => state.id === write.stateId);
  if (!state) throw new ValidationError("Unknown lifecycle state.");
  // SAFETY: standardTaskConfiguration creates categories exclusively from taskStatusValues.
  return state.category as TaskStatus;
}

export type TaskConfigurationRecord = {
  entityId: string;
  projectEntityId: string;
  status: TaskStatus;
};

/** Trusted composition: every input task has already passed the domain's access check. */
export async function taskConfigurations<T extends TaskConfigurationRecord>(
  ctx: RepositoryContext,
  tasks: T[],
): Promise<(T & TaskConfigurationMetadata)[]> {
  if (!tasks.length) return [];
  const organizationId = ctx.scope.organizationId;
  const projectIds = [...new Set(tasks.map((task) => task.projectEntityId))];
  const ids = tasks.map((task) => task.entityId);
  const catalogs = await ctx.db
    .select()
    .from(objectVariantCatalogs)
    .where(
      and(
        eq(objectVariantCatalogs.organizationId, organizationId),
        eq(objectVariantCatalogs.objectKey, "task"),
        inArray(objectVariantCatalogs.scopeId, projectIds),
      ),
    );
  const selections = await ctx.db
    .select()
    .from(objectVariantRecords)
    .where(
      and(
        eq(objectVariantRecords.organizationId, organizationId),
        eq(objectVariantRecords.objectKey, "task"),
        inArray(objectVariantRecords.entityId, ids),
      ),
    );
  const schema = activeExtensionSchema((await loadExtensionSchemas(ctx, ["task"])).get("task")!);
  const table = workspaceTasks(organizationId);
  const fields = schema.fields
    .filter(
      ({ owner, definition }) =>
        isScalarField(definition) &&
        (!owner.startsWith("project-task:") ||
          projectIds.some((id) => owner === `project-task:${id}`)),
    )
    .map(({ definition }) => definition);
  const values = schema.revision
    ? await ctx.db
        .select({
          entityId: table.entityId,
          version: sql<number>`"tasks".extension_version`,
          values: workspaceValues(organizationId, "task", fields),
        })
        .from(table)
        .where(and(eq(table.organizationId, organizationId), inArray(table.entityId, ids)))
    : [];
  const hidden = await hiddenFieldIds(ctx, schema);
  const byProject = new Map(
    catalogs.map((row) => [
      row.scopeId,
      { ...row, catalog: activeVariantCatalog(row.catalog, hidden) },
    ]),
  );
  const byTask = new Map(selections.map((row) => [row.entityId, row]));
  const extensionsByTask = new Map(values.map((row) => [row.entityId, row]));
  return tasks.map((task) => {
    const configured =
      byProject.get(task.projectEntityId) ?? standardTaskConfiguration(task.projectEntityId);
    const stored = byTask.get(task.entityId);
    const native = nativeTaskSelection(task.projectEntityId, task.status);
    let selection: VariantSelection | undefined;
    if (stored && stored.scopeId === task.projectEntityId)
      selection = {
        variantId: stored.variantId,
        stateId: stored.stateId ?? undefined,
        revision: stored.revision,
        version: stored.version,
      };
    else if (configured.catalog.variants.some((variant) => variant.id === native.variantId))
      selection = { ...native, revision: configured.revision };
    const variants: VariantMetadata = {
      catalog: configured.catalog,
      revision: configured.revision,
      selection,
      availableStateIds: availableStateIds(configured.catalog, selection),
    };
    const extensions = extensionsByTask.get(task.entityId);
    const scalarIds = new Set(
      scopedExtensionSchema(schema, task.projectEntityId)
        .fields.filter(({ definition }) => isScalarField(definition))
        .map(({ definition }) => definition.id),
    );
    return {
      ...task,
      variants,
      extensions: {
        schemaVersion: schema.revision,
        version: extensions?.version ?? 0,
        values: Object.fromEntries(
          Object.entries(extensions?.values ?? {}).filter(([id]) => scalarIds.has(id)),
        ),
      },
    };
  });
}

export async function taskConfiguration<T extends TaskConfigurationRecord>(
  ctx: RepositoryContext,
  task: T,
) {
  return (await taskConfigurations(ctx, [task]))[0]!;
}

/** Native memberships can be dropped on a move only when both scopes keep Standard unchanged. */
export async function releaseNativeTaskVariants(
  ctx: RepositoryContext,
  sourceId: string,
  destinationId: string,
  taskIds: string[],
) {
  const catalogs = await ctx.db
    .select()
    .from(objectVariantCatalogs)
    .where(
      and(
        eq(objectVariantCatalogs.organizationId, ctx.scope.organizationId),
        eq(objectVariantCatalogs.objectKey, "task"),
        inArray(objectVariantCatalogs.scopeId, [sourceId, destinationId]),
      ),
    );
  for (const projectId of [sourceId, destinationId]) {
    const stored = catalogs.find((row) => row.scopeId === projectId);
    if (!stored) continue;
    const standard = standardTaskConfiguration(projectId).catalog;
    const variant = standard.variants[0]!;
    const lifecycle = standard.lifecycles[0]!;
    if (
      !isDeepStrictEqual(
        stored.catalog.variants.find((row) => row.id === variant.id),
        variant,
      ) ||
      !isDeepStrictEqual(
        stored.catalog.lifecycles.find((row) => row.id === lifecycle.id),
        lifecycle,
      )
    )
      return false;
  }
  const selections = await ctx.db
    .select()
    .from(objectVariantRecords)
    .where(
      and(
        eq(objectVariantRecords.organizationId, ctx.scope.organizationId),
        eq(objectVariantRecords.objectKey, "task"),
        inArray(objectVariantRecords.entityId, taskIds),
      ),
    );
  const standard = standardTaskConfiguration(sourceId).catalog;
  if (
    selections.some(
      (selection) =>
        selection.scopeId !== sourceId ||
        selection.variantId !== standard.defaultVariantId ||
        !standard.lifecycles[0]!.states.some((state) => state.id === selection.stateId),
    )
  )
    return false;
  await ctx.db
    .delete(objectVariantRecords)
    .where(
      and(
        eq(objectVariantRecords.organizationId, ctx.scope.organizationId),
        eq(objectVariantRecords.objectKey, "task"),
        inArray(objectVariantRecords.entityId, taskIds),
      ),
    );
  return true;
}
