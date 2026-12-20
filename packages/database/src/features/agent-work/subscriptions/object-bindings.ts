import { variantObjectKeys } from "@substrate/contracts/records";

import type { DatabaseExecutor } from "../../../core/executor";
import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { agentObjectBindings } from "./object-bindings.schema";
import { bindingInput } from "./object-conditions";
import {
  compatibleBinding,
  compatibleFields,
  normalizeWorkflowCondition,
  objectDefinition,
} from "./object-definitions";
import { agentSubscriptions } from "./subscriptions.schema";
import { makeVariantWatch, validateVariantWatch } from "./variant-watch";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { z } from "zod";

/** Server-only provisioning. The authenticated human must be the consenting subscription owner. */
export async function bindObjectFields(
  context: RepositoryContext,
  subscriptionId: string,
  input: z.input<typeof bindingInput>,
) {
  const parsed = bindingInput.safeParse(input);
  if (!parsed.success) throw new ValidationError("Invalid object binding.");
  return context.transaction(async (ctx) => {
    const owner = await ctx.requireActiveActor();
    const [subscription] = await ctx.db
      .select()
      .from(agentSubscriptions)
      .where(
        and(
          eq(agentSubscriptions.organizationId, ctx.scope.organizationId),
          eq(agentSubscriptions.id, subscriptionId),
        ),
      );
    if (!subscription || owner.type !== "human" || owner.userId !== subscription.ownerUserId)
      throw new AccessDeniedError();
    const ownerAuthorized =
      subscription.status === "active" &&
      subscription.createdBy === "owner" &&
      subscription.taskStatus === null;
    const recordScope =
      subscription.scope !== "conversation" && subscription.scope !== "responsible";
    const contentDestination =
      subscription.destinationConversationId !== null && subscription.groups.includes("content");
    if (!ownerAuthorized || !recordScope || !contentDestination)
      throw new ValidationError("Use an active owner-authorized record subscription.");
    const definition = await objectDefinition(ctx, parsed.data.definitionId);
    if (!definition || !compatibleFields(parsed.data.fields, definition))
      throw new ValidationError("Unknown or incompatible fields.");
    const reader = RepositoryContext.forRead(ctx.db, {
      organizationId: ctx.scope.organizationId,
      actorEntityId: subscription.agentActorEntityId,
    });
    if (subscription.scopeEntityId) {
      const target = await ctx.requireAccess(subscription.scopeEntityId, "view");
      await reader.requireAccess(subscription.scopeEntityId, "view");
      if (
        definition.entityId
          ? target.entity.entityId !== definition.entityId &&
            target.entity.accessEntityId !== definition.entityId
          : subscription.scope === "record" && target.entity.entityType !== definition.id
      )
        throw new ValidationError("The definition is outside the authorized subscription scope.");
    }
    if (
      subscription.scope === "type" &&
      !subscription.entityTypes.some((type) =>
        definition.entityId ? type === "table" || type === "table_row" : type === definition.id,
      )
    )
      throw new ValidationError("The definition is outside the authorized subscription scope.");
    if (definition.entityId) {
      await ctx.requireAccess(definition.entityId, "view");
      await reader.requireAccess(definition.entityId, "view");
    }
    let variant = parsed.data.variant && makeVariantWatch(parsed.data.variant);
    if (variant) {
      if (
        !variantObjectKeys.some(
          (key) => key === definition.id || (key === "table_row" && !!definition.entityId),
        )
      )
        throw new ValidationError("This definition does not support variants.");
      variant = (await validateVariantWatch(ctx, definition.id, variant, true)).watch;
      await validateVariantWatch(reader, definition.id, variant);
      if (subscription.scopeEntityId && definition.id === "task") {
        const target = await ctx.requireAccess(subscription.scopeEntityId, "view");
        if (target.entity.accessEntityId !== variant.scopeId)
          throw new ValidationError("The variant is outside the authorized subscription scope.");
      }
    }
    const conditions = parsed.data.conditions.map((condition) => {
      const field = parsed.data.fields.find((field) => field.id === condition.fieldId);
      if (!field) throw new ValidationError("Conditions must use authorized watched fields.");
      return normalizeWorkflowCondition(definition, condition);
    });
    const readerDefinition = await objectDefinition(reader, parsed.data.definitionId);
    const fields = [
      ...parsed.data.fields.map((field) =>
        definition.fields.find((current) => current.id === field.id)!,
      ),
      ...(variant ? [variant] : []),
    ];
    if (!readerDefinition || !compatibleBinding(fields, conditions, readerDefinition))
      throw new AccessDeniedError();
    const [existing] = await ctx.db
      .select()
      .from(agentObjectBindings)
      .where(
        and(
          eq(agentObjectBindings.organizationId, ctx.scope.organizationId),
          eq(agentObjectBindings.subscriptionId, subscriptionId),
        ),
      );
    if ((existing?.revision ?? 0) !== parsed.data.expectedRevision)
      throw new ConflictError("The binding changed.");
    const [revised] = await ctx.db
      .update(agentSubscriptions)
      .set({
        revision: sql`${agentSubscriptions.revision} + 1`,
      })
      .where(
        and(
          eq(agentSubscriptions.organizationId, ctx.scope.organizationId),
          eq(agentSubscriptions.id, subscriptionId),
          eq(agentSubscriptions.revision, subscription.revision),
          eq(agentSubscriptions.status, "active"),
        ),
      )
      .returning({ revision: agentSubscriptions.revision });
    if (!revised) throw new ConflictError("The subscription changed.");
    const values = {
      subscriptionId,
      organizationId: ctx.scope.organizationId,
      revision: (existing?.revision ?? 0) + 1,
      subscriptionRevision: revised.revision,
      activatedAt: sql`statement_timestamp()`,
      definitionId: definition.id,
      definitionOrganizationId: definition.entityId ? ctx.scope.organizationId : null,
      definitionEntityId: definition.entityId,
      fields,
      conditions,
      disabledReason: null,
    };
    if (existing) {
      const [updated] = await ctx.db
        .update(agentObjectBindings)
        .set(values)
        .where(
          and(
            eq(agentObjectBindings.subscriptionId, subscriptionId),
            eq(agentObjectBindings.organizationId, ctx.scope.organizationId),
            eq(agentObjectBindings.revision, existing.revision),
          ),
        )
        .returning();
      if (!updated) throw new ConflictError("The binding changed.");
      return updated;
    }
    const [created] = await ctx.db
      .insert(agentObjectBindings)
      .values(values)
      .onConflictDoNothing()
      .returning();
    if (!created) throw new ConflictError("The binding changed.");
    return created;
  });
}

export async function disableObjectBinding(
  db: DatabaseExecutor,
  binding: typeof agentObjectBindings.$inferSelect,
  reason: string,
) {
  await db
    .update(agentObjectBindings)
    .set({ disabledReason: reason })
    .where(
      and(
        eq(agentObjectBindings.organizationId, binding.organizationId),
        eq(agentObjectBindings.subscriptionId, binding.subscriptionId),
        eq(agentObjectBindings.revision, binding.revision),
      ),
    );
}

/** Definition edits retire incompatible watches in the same transaction, even without a row edit. */
export async function revalidateObjectDefinitions(ctx: RepositoryContext, definitionIds: string[]) {
  if (!definitionIds.length) return;
  const bindings = await ctx.db
    .select()
    .from(agentObjectBindings)
    .where(
      and(
        eq(agentObjectBindings.definitionOrganizationId, ctx.scope.organizationId),
        inArray(agentObjectBindings.definitionEntityId, definitionIds),
      ),
    );
  for (const id of new Set(definitionIds)) {
    const definition = await objectDefinition(ctx, id);
    for (const binding of bindings.filter((binding) => binding.definitionEntityId === id))
      if (!definition || !compatibleBinding(binding.fields, binding.conditions, definition))
        await disableObjectBinding(ctx.db, binding, "incompatible_definition");
  }
}
