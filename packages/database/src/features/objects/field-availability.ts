import {
  readFieldChange,
  type FieldChangeInput,
  type FieldManagementResult,
} from "@substrate/contracts/objects/availability";
import type { ChangeObjectFieldAvailability } from "@substrate/contracts/objects/fields";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { objectExtensionSchemas } from "../../core/objects/extensions/schema";
import type { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { agentObjectBindings } from "../agent-work/subscriptions/object-bindings.schema";
import { agentSubscriptions } from "../agent-work/subscriptions/subscriptions.schema";
import { workspaceProjects } from "../projects/schema";
import { hasNativeLayoutItem } from "../projects/task-layout-availability";
import { claimExtensionSchema } from "./extensions/catalog";
import { loadFieldManagement } from "./field-management";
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
  supplied: FieldChangeInput,
): Promise<FieldManagementResult> {
  return ctx.transaction(async (tx) => {
    // oxlint-disable-next-line no-unused-expressions -- The effects getter rejects read-only contexts.
    tx.effects;
    const input = readFieldChange(supplied);
    if (!input) throw new ValidationError("Invalid field availability change.");
    const { objectKey, fieldId, projectEntityId, expectedSchemaVersion, action } = input;
    const { schema, fields } = await loadFieldManagement(tx, input, true);
    if (schema.revision !== expectedSchemaVersion)
      throw new ConflictError("The object schema changed. Reload it and try again.");
    const field = fields.find(({ id }) => id === fieldId);
    if (!field) throw new ValidationError("Unknown or unsupported field in this scope.");
    const extension = field.kind === "extension";
    const retired = action === "retire";
    if (field.retired === retired)
      throw new ConflictError("The field already has this availability.");
    const retiredFieldIds = retired
      ? [...schema.retiredFieldIds, fieldId]
      : schema.retiredFieldIds.filter((id) => id !== fieldId);
    const organizationId = tx.scope.organizationId;
    if (schema.revision === 0) {
      const [created] = await tx.db
        .insert(objectExtensionSchemas)
        .values({ organizationId, objectKey })
        .onConflictDoNothing()
        .returning({ revision: objectExtensionSchemas.revision });
      if (!created) throw new ConflictError("The object schema changed. Reload it and try again.");
    } else {
      await claimExtensionSchema(tx, schema, expectedSchemaVersion);
    }
    if (retired) await requireUnusedField(tx, input, extension);
    if (objectKey === "task") await invalidateTaskConfiguration(tx, fieldId, extension, retired);
    const schemaVersion = schema.revision + 1;
    // Claims protect the schema and project grant, but membership and actor status
    // can change while any of the preceding writes wait. Guard the final write itself.
    const [changed] = await tx.db
      .update(objectExtensionSchemas)
      .set({ retiredFieldIds, revision: schemaVersion })
      .where(
        and(
          eq(objectExtensionSchemas.organizationId, organizationId),
          eq(objectExtensionSchemas.objectKey, objectKey),
          tx.activeHumanAdminCondition(),
          projectEntityId
            ? tx.readable(sql`${projectEntityId}::uuid`, "owner", "project")
            : undefined,
        ),
      )
      .returning({ revision: objectExtensionSchemas.revision });
    if (!changed) throw new AccessDeniedError();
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
