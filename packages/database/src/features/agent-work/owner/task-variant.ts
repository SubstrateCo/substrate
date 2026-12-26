import {
  taskVariantConditionError,
  type OwnerCreateSubscriptionInput,
  type TaskVariantCondition,
} from "@substrate/contracts/agent-work";

import type { RepositoryContext } from "../../../core/repository-context";
import { ConflictError, ValidationError } from "../../../errors";
import { bindObjectFields } from "../subscriptions/object-bindings";
import { agentObjectBindings } from "../subscriptions/object-bindings.schema";
import { updateSubscription, type SubscriptionRow } from "../subscriptions/subscriptions";
import { agentSubscriptions } from "../subscriptions/subscriptions.schema";
import {
  makeVariantWatch,
  validateVariantWatch,
  variantWatch,
} from "../subscriptions/variant-watch";
import { and, eq, inArray } from "drizzle-orm";

type Binding = typeof agentObjectBindings.$inferSelect;

export async function taskVariantBindings(ctx: RepositoryContext, rows: SubscriptionRow[]) {
  const ids = rows.flatMap((row) => (row.scope === "container" ? [row.id] : []));
  const bindings = ids.length
    ? await ctx.db
        .select()
        .from(agentObjectBindings)
        .where(
          and(
            eq(agentObjectBindings.organizationId, ctx.scope.organizationId),
            inArray(agentObjectBindings.subscriptionId, ids),
            eq(agentObjectBindings.definitionId, "task"),
          ),
        )
    : [];
  return new Map(bindings.map((binding) => [binding.subscriptionId, binding]));
}

/** Compound server-provisioned watches cannot be edited as a single variant condition. */
export function taskVariantOf(
  row: SubscriptionRow,
  binding?: Binding,
): TaskVariantCondition | undefined {
  if (!binding || binding.fields.length !== 1 || binding.conditions.length) return;
  const watch = variantWatch(binding.fields);
  if (row.scope !== "container" || watch?.scopeId !== row.scopeEntityId) return;
  return {
    variantId: watch.variantId,
    expectedRevision: watch.expectedRevision,
    fromStateId: watch.fromStateId,
    toStateId: watch.toStateId,
    changedTo: watch.changedTo,
  };
}

export async function requireTaskVariant(
  ctx: RepositoryContext,
  row: SubscriptionRow,
  condition: TaskVariantCondition,
) {
  const message = taskVariantConditionError({ ...row.filter, scope: row.scope });
  if (message) throw new ValidationError(message);
  if (!row.destinationConversationId)
    throw new ValidationError(
      "Task workflow conditions need a harness agent with a conversation destination.",
    );
  await ctx.requireAccess(row.scopeEntityId!, "view", { type: "project" });
  await validateVariantWatch(
    ctx,
    "task",
    makeVariantWatch({ ...condition, scopeId: row.scopeEntityId! }),
    true,
  );
}

export function requireSameTaskVariant(
  row: SubscriptionRow,
  binding: Binding | undefined,
  input: Omit<OwnerCreateSubscriptionInput, "organizationId">,
) {
  const saved = taskVariantOf(row, binding);
  const requested = input.taskVariant!;
  const sameCondition =
    saved &&
    (["variantId", "expectedRevision", "fromStateId", "toStateId", "changedTo"] as const).every(
      (key) => saved[key] === requested[key],
    );
  const sameInstruction =
    row.instructions === input.instructions &&
    (row.mode === "standing") === (input.standing ?? false);
  const authorized =
    row.createdBy === "owner" &&
    binding?.disabledReason === null &&
    binding.subscriptionRevision === row.revision;
  if (!sameCondition || !sameInstruction || !authorized)
    throw new ConflictError(
      "This target already has a subscription with different conditions. Edit it instead.",
    );
}

/** Bind while active inside the owner's transaction, preserving the saved pause at commit. */
export async function rebindTaskVariant(
  ctx: RepositoryContext,
  row: SubscriptionRow,
  condition: TaskVariantCondition,
  binding?: Binding,
) {
  const paused = row.status === "paused";
  const pause = { pauseReason: row.pauseReason, pausedAt: row.pausedAt };
  if (paused) row = await updateSubscription(ctx.db, row, { paused: false }, "owner");
  const bound = await bindObjectFields(ctx, row.id, {
    definitionId: "task",
    expectedRevision: binding?.revision ?? 0,
    fields: [],
    variant: { ...condition, scopeId: row.scopeEntityId! },
  });
  row = { ...row, revision: bound.subscriptionRevision };
  if (!paused) return row;
  row = await updateSubscription(ctx.db, row, { paused: true }, "owner");
  const [restored] = await ctx.db
    .update(agentSubscriptions)
    .set(pause)
    .where(
      and(
        eq(agentSubscriptions.organizationId, row.organizationId),
        eq(agentSubscriptions.id, row.id),
        eq(agentSubscriptions.revision, row.revision),
        eq(agentSubscriptions.status, "paused"),
      ),
    )
    .returning();
  if (!restored) throw new ConflictError("The subscription changed. Try again.");
  return restored;
}

export async function clearTaskVariant(
  ctx: RepositoryContext,
  row: SubscriptionRow,
  binding: Binding,
) {
  const [updated] = await ctx.db
    .update(agentSubscriptions)
    .set({ revision: row.revision + 1 })
    .where(
      and(
        eq(agentSubscriptions.organizationId, row.organizationId),
        eq(agentSubscriptions.id, row.id),
        eq(agentSubscriptions.revision, row.revision),
      ),
    )
    .returning();
  if (!updated) throw new ConflictError("The subscription changed. Try again.");
  const [removed] = await ctx.db
    .delete(agentObjectBindings)
    .where(
      and(
        eq(agentObjectBindings.organizationId, row.organizationId),
        eq(agentObjectBindings.subscriptionId, row.id),
        eq(agentObjectBindings.revision, binding.revision),
      ),
    )
    .returning({ id: agentObjectBindings.subscriptionId });
  if (!removed) throw new ConflictError("The binding changed.");
  return updated;
}
