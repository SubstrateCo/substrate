import { appIds } from "@substrate/contracts/apps";
import {
  changeObjectFieldAvailabilityInput,
  fieldDeletionPolicy,
  type ChangeObjectFieldAvailability,
} from "@substrate/contracts/objects/fields";
import { realtimeKeys } from "@substrate/contracts/realtime";

import type { ObjectDefinition } from "../../core/objects";
import { objectExtensionSchemas } from "../../core/objects/extensions/schema";
import type { RepositoryContext } from "../../core/repository-context";
import { ConflictError, ValidationError } from "../../errors";
import { agentObjectBindings } from "../agent-work/subscriptions/object-bindings.schema";
import { agentSubscriptions } from "../agent-work/subscriptions/subscriptions.schema";
import { workspaceProjects } from "../projects/schema";
import { hasNativeLayoutItem } from "../projects/task-layout-availability";
import { claimExtensionSchema, readExtensionSchema } from "./extensions/catalog";
import { nativeObjectDefinition } from "./native";
import { nativeFieldRetirementPolicy } from "./native-field-policy";
import { authorizeVariantScope } from "./variants/catalog";
import { objectVariantCatalogs } from "./variants/schema";
import { and, eq, isNull, or, sql } from "drizzle-orm";

async function requireUnusedField(
  ctx: RepositoryContext,
  { objectKey, fieldId }: ChangeObjectFieldAvailability,
  extension: boolean,
) {
  const [binding] = await ctx.db
    .select({ id: agentObjectBindings.subscriptionId })
    .from(agentObjectBindings)
    .innerJoin(
      agentSubscriptions,
      and(
        eq(agentSubscriptions.organizationId, agentObjectBindings.organizationId),
        eq(agentSubscriptions.id, agentObjectBindings.subscriptionId),
        eq(agentSubscriptions.revision, agentObjectBindings.subscriptionRevision),
      ),
    )
    .where(
      and(
        eq(agentObjectBindings.organizationId, ctx.scope.organizationId),
        eq(agentObjectBindings.definitionId, objectKey),
        isNull(agentObjectBindings.disabledReason),
        eq(agentSubscriptions.status, "active"),
        // Conditions may only use watched fields.
        sql`${agentObjectBindings.fields} @> ${JSON.stringify([{ id: fieldId }])}::jsonb`,
      ),
    )
    .limit(1);
  if (binding) throw new ConflictError("An active subscription watches this field.");

  // Task workflows bind extension IDs. A native status category is independent of availability.
  if (!extension || objectKey !== "task") return;
  const requiredFieldIds = [fieldId];
  const [workflow] = await ctx.db
    .select({ id: objectVariantCatalogs.scopeId })
    .from(objectVariantCatalogs)
    .where(
      and(
        eq(objectVariantCatalogs.organizationId, ctx.scope.organizationId),
        eq(objectVariantCatalogs.objectKey, objectKey),
        or(
          ...[
            { variants: [{ fields: [{ fieldId, required: true }] }] },
            { lifecycles: [{ states: [{ requiredFieldIds }] }] },
            { lifecycles: [{ transitions: [{ requiredFieldIds }] }] },
          ].map(
            (condition) =>
              sql`${objectVariantCatalogs.catalog} @> ${JSON.stringify(condition)}::jsonb`,
          ),
        ),
      ),
    )
    .limit(1);
  if (workflow) throw new ConflictError("A task workflow requires this field.");
}

async function invalidateTaskConfiguration(
  ctx: RepositoryContext,
  fieldId: string,
  extension: boolean,
  retired: boolean,
) {
  const { organizationId } = ctx.scope;
  if (extension) {
    // The project editor revision includes its catalog revision, even for shared fields.
    await ctx.db
      .update(objectVariantCatalogs)
      .set({ revision: sql`${objectVariantCatalogs.revision} + 1` })
      .where(
        and(
          eq(objectVariantCatalogs.organizationId, organizationId),
          eq(objectVariantCatalogs.objectKey, "task"),
          sql`${objectVariantCatalogs.catalog} @> ${JSON.stringify({ variants: [{ fields: [{ fieldId }] }] })}::jsonb`,
        ),
      );
  } else if (!retired && hasNativeLayoutItem(fieldId)) {
    // Each hidden native item contributes one to the editor revision, even on new projects.
    // Restoring removes that contribution, so persist two to advance the revision by one.
    const projects = workspaceProjects(organizationId);
    await ctx.db
      .update(projects)
      .set({ taskConfigurationRevision: sql`${projects.taskConfigurationRevision} + 2` })
      .where(eq(projects.organizationId, organizationId));
  }
}

/** Internal catalog command. Retain native bindings, extension definitions and all stored cells. */
export function changeObjectFieldAvailability(
  ctx: RepositoryContext,
  supplied: ChangeObjectFieldAvailability,
) {
  return ctx.transaction(async (tx) => {
    void tx.effects;
    await tx.requireOrganizationAdmin({ human: true });
    const parsed = changeObjectFieldAvailabilityInput.safeParse(supplied);
    if (!parsed.success) throw new ValidationError("Invalid field availability change.");
    const { objectKey, fieldId, projectEntityId, expectedSchemaVersion, action } = parsed.data;
    if (projectEntityId)
      await authorizeVariantScope(tx, { objectKey: "task", scopeId: projectEntityId }, true);
    const schema = await readExtensionSchema(tx, objectKey);
    if (schema.revision !== expectedSchemaVersion)
      throw new ConflictError("The object schema changed. Reload it and try again.");
    // readExtensionSchema has already checked the actor and the object's required apps.
    const native: ObjectDefinition | undefined = nativeObjectDefinition(
      tx.scope.organizationId,
      objectKey,
      appIds,
    );
    const extension = schema.fields.find((field) => field.definition.id === fieldId);
    const inScope = projectEntityId
      ? extension?.owner === `project-task:${projectEntityId}`
      : !extension?.owner.startsWith("project-task:");
    if (!native || !inScope || (!extension && !Object.hasOwn(native.fields, fieldId)))
      throw new ValidationError("Unknown field in this scope.");
    if (fieldDeletionPolicy(native, fieldId).requiredForIdentity)
      throw new ValidationError("The primary field cannot be retired.");

    const retired = action === "retire";
    if (
      retired &&
      !extension &&
      (native.fields[fieldId]?.protected ||
        nativeFieldRetirementPolicy(objectKey, fieldId) !== "supported")
    )
      throw new ValidationError("This native field cannot be retired.");
    if (schema.retiredFieldIds.includes(fieldId) === retired)
      throw new ConflictError("The field already has this availability.");
    const retiredFieldIds = retired
      ? [...schema.retiredFieldIds, fieldId]
      : schema.retiredFieldIds.filter((id) => id !== fieldId);
    const organizationId = tx.scope.organizationId;
    if (schema.revision === 0) {
      const [created] = await tx.db
        .insert(objectExtensionSchemas)
        .values({ organizationId, objectKey, retiredFieldIds })
        .onConflictDoNothing()
        .returning({ revision: objectExtensionSchemas.revision });
      if (!created) throw new ConflictError("The object schema changed. Reload it and try again.");
    } else {
      await claimExtensionSchema(tx, schema, expectedSchemaVersion);
      await tx.db
        .update(objectExtensionSchemas)
        .set({ retiredFieldIds, revision: schema.revision + 1 })
        .where(
          and(
            eq(objectExtensionSchemas.organizationId, organizationId),
            eq(objectExtensionSchemas.objectKey, objectKey),
          ),
        );
    }
    if (retired) await requireUnusedField(tx, parsed.data, !!extension);
    if (objectKey === "task") await invalidateTaskConfiguration(tx, fieldId, !!extension, retired);
    const schemaVersion = schema.revision + 1;
    tx.effects.hint({
      domain: "records",
      availabilityObject: objectKey,
      ...(projectEntityId
        ? {
            audience: realtimeKeys.entity(organizationId, projectEntityId),
            projectId: projectEntityId,
          }
        : { audience: realtimeKeys.organization(organizationId) }),
    });
    tx.effects.auditSchema({
      organizationId,
      actorEntityId: tx.scope.actorEntityId,
      objectKey,
      action,
      revision: schemaVersion,
    });
    return { objectKey, fieldId, retired, schemaVersion };
  });
}
