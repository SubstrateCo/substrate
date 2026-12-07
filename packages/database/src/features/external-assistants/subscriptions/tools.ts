import type {
  ExternalToolInput,
  ExternalToolOutput,
} from "@substrate/contracts/external-assistants/tools";

import type { RepositoryContext } from "../../../core/repository-context";
import { ValidationError } from "../../../errors";
import { newest, newestFirstPagination, olderThan, position } from "../../mcp/pagination";
import {
  createExternalSubscription,
  deleteExternalSubscription,
  externalSubscriptionViews,
  requireExternalSubscription,
  requireScopeConversation,
  updateExternalSubscription,
  type ExternalSubscriptionRow,
  type SubscribingAssistant,
} from "./subscriptions";
import { externalSubscriptions } from "./subscriptions.schema";
import { and, desc, eq } from "drizzle-orm";

/**
 * A replayed subscribe returns its stored result only while the assistant can still open what it
 * names, as the agent tool's targets require.
 */
export async function requireSubscribeReplay(
  ctx: RepositoryContext,
  assistant: SubscribingAssistant,
  input: ExternalToolInput<"subscribe">,
) {
  if (input.recordId) await ctx.requireAccess(input.recordId, "view");
  if (input.conversationId) await requireScopeConversation(ctx.db, assistant, input.conversationId);
}

/**
 * The subscription tools of an external assistant. `ctx` is the assistant actor's context in the
 * caller's transaction; the caller parses input and output and keeps the request ledger.
 */
export function externalSubscriptionTools(ctx: RepositoryContext, assistant: SubscribingAssistant) {
  const { db } = ctx;
  const views = (rows: ExternalSubscriptionRow[]) =>
    externalSubscriptionViews(ctx, assistant, rows);
  return {
    async subscribe(
      input: ExternalToolInput<"subscribe">,
    ): Promise<ExternalToolOutput<"subscribe">> {
      const { subscription, created } = await createExternalSubscription(ctx, assistant, {
        scope: input.scope,
        recordId: input.recordId,
        recordTypes: input.recordTypes,
        conversationId: input.conversationId,
        groups: input.events,
        changedFields: input.changedFields,
        instructions: input.instructions,
      });
      const [view] = await views([subscription]);
      return { ...view!, created };
    },

    async update_subscription(
      input: ExternalToolInput<"update_subscription">,
    ): Promise<ExternalToolOutput<"update_subscription">> {
      const { requestId: _, subscriptionId, events, ...rest } = input;
      const changes = { ...rest, groups: events };
      if (Object.values(changes).every((value) => value === undefined))
        throw new ValidationError(
          "Supply at least one of instructions, events, changedFields and paused.",
        );
      const row = await requireExternalSubscription(db, assistant, subscriptionId);
      const [view] = await views([await updateExternalSubscription(db, row, changes)]);
      return view!;
    },

    async unsubscribe(
      input: ExternalToolInput<"unsubscribe">,
    ): Promise<ExternalToolOutput<"unsubscribe">> {
      await deleteExternalSubscription(
        db,
        await requireExternalSubscription(db, assistant, input.subscriptionId),
      );
      return { deleted: true };
    },

    async list_subscriptions(
      input: ExternalToolInput<"list_subscriptions">,
    ): Promise<ExternalToolOutput<"list_subscriptions">> {
      const p = newestFirstPagination(ctx.scope, "list_subscriptions", input);
      const createdAt = newest(externalSubscriptions.createdAt);
      const rows = await db
        .select()
        .from(externalSubscriptions)
        .where(
          and(
            eq(externalSubscriptions.assistantId, assistant.assistantId),
            olderThan(p, createdAt, externalSubscriptions.id),
          ),
        )
        .orderBy(desc(createdAt), desc(externalSubscriptions.id))
        .limit(p.take);
      const page = p.page(rows, (row) => position({ id: row.id, at: row.createdAt }));
      return { ...page, items: await views(page.items) };
    },
  };
}
