import { eventGroupMeanings, eventGroups, type EventGroup } from "@substrate/contracts/activity";
import type { TurnPlace } from "@substrate/contracts/agent-tools";
import type { McpInput, McpOutput } from "@substrate/contracts/agent-tools/tools";
import type { SubscriptionView } from "@substrate/contracts/agent-work";

import type { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { subscriptionViews } from "../../agent-work/owner/subscriptions";
import { unexpiredSubscription } from "../../agent-work/subscriptions/automatic";
import {
  createSubscription,
  deleteSubscription,
  requireSubscription,
  updateSubscription,
  type SubscribingAgent,
  type SubscriptionRow,
} from "../../agent-work/subscriptions/subscriptions";
import { agentSubscriptions } from "../../agent-work/subscriptions/subscriptions.schema";
import { newest, newestFirstPagination, olderThan, position } from "../pagination";
import { and, desc, eq } from "drizzle-orm";

const unknownSubscription =
  "You have no subscription with this ID. list_subscriptions shows your subscriptions.";

function subscriptionResult(view: SubscriptionView): McpOutput<"update_subscription"> {
  // A conversation subscription hears every message; it has no kinds of events.
  const kinds: readonly EventGroup[] = view.scope === "conversation" ? [] : eventGroups;
  return {
    subscriptionId: view.id,
    scope: view.scope,
    record: view.scopeRecord && {
      recordId: view.scopeRecord.id,
      type: view.scopeRecord.entityType,
      title: view.scopeRecord.title,
    },
    conversation: view.scopeConversation && {
      conversationId: view.scopeConversation.id,
      kind: view.scopeConversation.kind,
      name: view.scopeConversation.title,
    },
    threadId: view.scopeThreadId,
    recordTypes: view.entityTypes,
    events: view.groups.filter((group) => kinds.includes(group)),
    notDelivered: kinds.flatMap((group) =>
      view.groups.includes(group) ? [] : [`${group}: ${eventGroupMeanings[group]}`],
    ),
    changedFields: view.changedFields,
    includeAgents: view.includeAgents,
    paused: view.status === "paused",
    pauseReason: view.pauseReason,
    createdBy: view.createdBy,
    expiresAt: view.expiresAt ?? null,
    instructions: view.instructions,
    destination: view.destination,
    figures: view.figures,
    lastEventAt: view.lastEventAt,
    lastFiredAt: view.lastFiredAt,
  };
}

/**
 * The subscription tools of an agent of either kind, which acts in `ctx` as its own actor: a
 * harness agent in a turn, an external agent for its owner. `asked` is where a harness agent's
 * owner asked for the subscription, when its reports continue that request; an external agent's
 * events reach its inbox instead.
 */
export function mcpSubscriptionTools(
  ctx: RepositoryContext,
  agent: SubscribingAgent,
  asked?: TurnPlace,
) {
  const { db } = ctx;
  const owner = { organizationId: agent.organizationId, userId: agent.ownerUserId };
  const ownSubscription = (subscriptionId: string) =>
    requireSubscription(db, owner, subscriptionId, agent.userAgentId).catch((error: Error) => {
      if (error instanceof AccessDeniedError) throw new ValidationError(unknownSubscription);
      throw error;
    });
  const results = async (rows: SubscriptionRow[]) =>
    (await subscriptionViews(ctx, rows)).map(subscriptionResult);
  return {
    async subscribe(input: McpInput<"subscribe">): Promise<McpOutput<"subscribe">> {
      const { subscription, created } = await createSubscription(
        db,
        agent,
        {
          scope: input.scope,
          recordId: input.recordId,
          recordTypes: input.recordTypes,
          conversationId: input.conversationId,
          threadId: input.threadId,
          groups: input.events,
          changedFields: input.changedFields,
          instructions: input.instructions,
          destination: input.destination ?? asked,
        },
        "agent",
      );
      return { ...(await results([subscription]))[0]!, created };
    },
    async update_subscription(
      input: McpInput<"update_subscription">,
    ): Promise<McpOutput<"update_subscription">> {
      const { requestId: _, subscriptionId, events, ...rest } = input;
      const changes = { ...rest, groups: events };
      if (Object.values(changes).every((value) => value === undefined))
        throw new ValidationError(
          "Supply at least one of instructions, events, changedFields, threadId and paused.",
        );
      const updated = await updateSubscription(
        db,
        await ownSubscription(subscriptionId),
        changes,
        "agent",
      );
      return (await results([updated]))[0]!;
    },
    async unsubscribe(input: McpInput<"unsubscribe">): Promise<McpOutput<"unsubscribe">> {
      await deleteSubscription(db, await ownSubscription(input.subscriptionId));
      return { deleted: true as const };
    },
    async list_subscriptions(
      input: McpInput<"list_subscriptions">,
    ): Promise<McpOutput<"list_subscriptions">> {
      const p = newestFirstPagination(ctx.scope, "list_subscriptions", input);
      const createdAt = newest(agentSubscriptions.createdAt);
      const rows = await db
        .select()
        .from(agentSubscriptions)
        .where(
          and(
            eq(agentSubscriptions.organizationId, owner.organizationId),
            eq(agentSubscriptions.userAgentId, agent.userAgentId),
            unexpiredSubscription(),
            olderThan(p, createdAt, agentSubscriptions.id),
          ),
        )
        .orderBy(desc(createdAt), desc(agentSubscriptions.id))
        .limit(p.take);
      const page = p.page(rows, (row) => position({ id: row.id, at: row.createdAt }));
      return { ...page, items: await results(page.items) };
    },
  };
}
