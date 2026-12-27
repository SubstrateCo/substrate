import type {
  OwnerCreateSubscriptionInput,
  OwnerUpdateSubscriptionInput,
  SubscriptionConversationKind,
  SubscriptionView,
} from "@substrate/contracts/agent-work";
import { taskVariantConditionError } from "@substrate/contracts/agent-work";
import type { EntityType } from "@substrate/contracts/records";

import { userAgentActor } from "../../../core/actors/provisioning/provisioning";
import { userAgents } from "../../../core/actors/user-agents.schema";
import { displayTitle } from "../../../core/entities/header";
import { entities } from "../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { toIsoOrNull } from "../../../core/values";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { visibleConversations } from "../../messaging/access";
import { conversationDisplayName } from "../../messaging/display-name";
import { messagingConversations } from "../../messaging/schema";
import { createMessagingService } from "../../messaging/service";
import { unexpiredSubscription } from "../subscriptions/automatic";
import { subscriptionNextRuns } from "../subscriptions/next-run";
import { subscriptionFigures } from "../subscriptions/review/figures";
import { admitSetupReview } from "../subscriptions/review/review";
import {
  createSubscription,
  deleteSubscription,
  requireSubscription,
  updateSubscription,
  type SubscribingAgent,
  type SubscriptionChanges,
  type SubscriptionRow,
} from "../subscriptions/subscriptions";
import { agentSubscriptions } from "../subscriptions/subscriptions.schema";
import { place } from "../views";
import {
  clearTaskVariant,
  rebindTaskVariant,
  requireSameTaskVariant,
  requireTaskVariant,
  taskVariantBindings,
  taskVariantOf,
} from "./task-variant";
import { requireOwnedAgent } from "./views";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";

/** The figures of a subscription view cover this many days. */
const subscriptionFiguresDays = 30;

/**
 * The channels and groups of conversation scopes. The title is null when the subscription's owner
 * cannot open the conversation now.
 */
async function scopeConversations(ctx: RepositoryContext, rows: SubscriptionRow[]) {
  const found = new Map<string, NonNullable<SubscriptionView["scopeConversation"]>>();
  const owners = new Set(rows.flatMap((row) => (row.scopeConversationId ? row.ownerUserId : [])));
  for (const userId of owners) {
    const ids = [
      ...new Set(
        rows.flatMap((row) =>
          row.ownerUserId === userId && row.scopeConversationId ? row.scopeConversationId : [],
        ),
      ),
    ];
    const viewer = { userId, organizationId: ctx.scope.organizationId };
    const conversations = await ctx.db
      .select({
        id: messagingConversations.id,
        kind: sql<SubscriptionConversationKind>`${messagingConversations.kind}`,
        title: sql<
          string | null
        >`CASE WHEN ${visibleConversations(ctx.db, viewer)} THEN ${conversationDisplayName(ctx.db, {
          userId,
          excludeActorId: ctx.scope.actorEntityId,
        })} END`,
      })
      .from(messagingConversations)
      .where(inArray(messagingConversations.id, ids));
    for (const conversation of conversations) found.set(conversation.id, conversation);
  }
  return found;
}

/**
 * Views of subscriptions for the reader of `ctx`: their owner, or their agent, which reads through
 * its owner's grants. The scope record or conversation keeps its ID and type; its title is null
 * when the reader cannot open it now.
 */
export async function subscriptionViews(
  ctx: RepositoryContext,
  rows: SubscriptionRow[],
  now = new Date(),
): Promise<SubscriptionView[]> {
  const since = new Date(now.getTime() - subscriptionFiguresDays * 86_400_000);
  const figures = await subscriptionFigures(ctx.db, rows, since);
  const nextRuns = await subscriptionNextRuns(ctx.db, rows, now);
  const scopeIds = [...new Set(rows.flatMap((row) => row.scopeEntityId ?? []))];
  const records = scopeIds.length
    ? await ctx.db
        .select({
          id: entities.entityId,
          entityType: sql<EntityType>`${entities.entityType}`,
          title: sql<
            string | null
          >`CASE WHEN ${ctx.readable(entities.entityId)} THEN ${displayTitle()} END`,
        })
        .from(entities)
        .where(
          and(
            eq(entities.organizationId, ctx.scope.organizationId),
            inArray(entities.entityId, scopeIds),
          ),
        )
    : [];
  const recordOf = new Map(records.map((record) => [record.id, record]));
  const bindings = await taskVariantBindings(ctx, rows);
  const conversationOf = await scopeConversations(ctx, rows);
  return rows.map((row) => {
    const record = row.scopeEntityId ? recordOf.get(row.scopeEntityId) : undefined;
    const view: SubscriptionView = {
      id: row.id,
      userAgentId: row.userAgentId,
      scope: row.scope,
      scopeRecord: record ?? null,
      scopeConversation: row.scopeConversationId
        ? (conversationOf.get(row.scopeConversationId) ?? null)
        : null,
      scopeThreadId: row.scopeThreadId,
      rootMessagesOnly: row.filter.rootMessagesOnly,
      entityTypes: row.entityTypes,
      groups: row.filter.groups,
      actions: row.filter.actions,
      changedFields: row.filter.changedFields,
      taskStatus: row.filter.taskStatus,
      stopOnCompletion: row.mode === "completion_watch",
      status: row.status,
      pauseReason: row.pauseReason,
      createdBy: row.createdBy,
      expiresAt: toIsoOrNull(row.expiresAt),
      instructions: row.instructions,
      standing: row.mode === "standing",
      destination: place(row.destinationConversationId, row.destinationThreadId),
      figures: figures.get(row.id)!,
      lastEventAt: toIsoOrNull(row.lastEventAt),
      lastFiredAt: toIsoOrNull(row.lastFiredAt),
      nextRun: nextRuns.get(row.id) ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
    if (record?.entityType === "project" && record.title !== null) {
      const condition = taskVariantOf(row, bindings.get(row.id));
      if (condition) view.taskVariant = condition;
    }
    return view;
  });
}

/**
 * The kind of the owner's agent in this workspace: subscriptions are for agents of either kind.
 * Fails for an agent the caller does not own.
 */
async function ownedAgentKind(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  userAgentId: string,
) {
  const [agent] = await db
    .select({ kind: userAgents.kind })
    .from(userAgents)
    .where(
      and(
        eq(userAgents.id, userAgentId),
        eq(userAgents.userId, identity.userId),
        eq(userAgents.organizationId, identity.organizationId),
        isNull(userAgents.deletedAt),
      ),
    );
  if (!agent) throw new AccessDeniedError();
  return agent.kind;
}

/** The owner's agent of either kind as a subscription owner. */
async function ownedAgentRef(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  userAgentId: string,
  kind: SubscribingAgent["kind"],
): Promise<SubscribingAgent> {
  const owner = { organizationId: identity.organizationId, userId: identity.userId };
  const actor = await userAgentActor(db, { ...owner, userAgentId, kind });
  return {
    organizationId: identity.organizationId,
    userAgentId,
    agentActorEntityId: actor.entityId,
    ownerUserId: identity.userId,
    kind,
  };
}

/** The agent's subscriptions, newest first, for an agent of either kind. */
export async function listOwnerSubscriptions(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  userAgentId: string,
) {
  await ownedAgentKind(ctx.db, identity, userAgentId);
  const rows = await ctx.db
    .select()
    .from(agentSubscriptions)
    .where(
      and(
        eq(agentSubscriptions.organizationId, identity.organizationId),
        eq(agentSubscriptions.ownerUserId, identity.userId),
        eq(agentSubscriptions.userAgentId, userAgentId),
        unexpiredSubscription(),
      ),
    )
    .orderBy(desc(agentSubscriptions.createdAt), desc(agentSubscriptions.id));
  return subscriptionViews(ctx, rows);
}

export async function ownerCreateSubscription(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  input: Omit<OwnerCreateSubscriptionInput, "organizationId">,
) {
  return ctx.transaction(async (ctx) => {
    const kind = await ownedAgentKind(ctx.db, identity, input.userAgentId);
    const agent = await ownedAgentRef(ctx.db, identity, input.userAgentId, kind);
    if (input.taskVariant) {
      const message = taskVariantConditionError({ ...input, groups: input.events });
      if (message) throw new ValidationError(message);
    }
    const { subscription, created } = await createSubscription(
      ctx.db,
      agent,
      {
        scope: input.scope,
        recordId: input.recordId,
        recordTypes: input.recordTypes,
        conversationId: input.conversationId,
        threadId: input.threadId,
        rootMessagesOnly: input.rootMessagesOnly,
        groups: input.events,
        actions: input.actions,
        changedFields: input.changedFields,
        taskStatus: input.taskStatus ?? undefined,
        instructions: input.instructions,
        standing: input.standing,
      },
      "owner",
    );
    let saved = subscription;
    if (input.taskVariant) {
      const binding = (await taskVariantBindings(ctx, [saved])).get(saved.id);
      await requireTaskVariant(ctx, saved, input.taskVariant);
      if (created) saved = await rebindTaskVariant(ctx, saved, input.taskVariant, binding);
      else requireSameTaskVariant(saved, binding, input);
    }
    return (await subscriptionViews(ctx, [saved]))[0]!;
  });
}

export async function ownerUpdateSubscription(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  subscriptionId: string,
  changes: OwnerUpdateSubscriptionInput["changes"],
) {
  return ctx.transaction(async (ctx) => {
    const row = await requireSubscription(ctx.db, identity, subscriptionId);
    const binding = (await taskVariantBindings(ctx, [row])).get(row.id);
    const previous = taskVariantOf(row, binding);
    const condition = changes.taskVariant === undefined ? previous : changes.taskVariant;
    const otherBinding = binding && !previous;
    if (changes.taskVariant !== undefined && otherBinding)
      throw new ValidationError(
        "This subscription has additional server-managed workflow conditions.",
      );
    // Fresh owner input is dated by PostgreSQL. Use that clock for the pause boundary too.
    const [clock] =
      changes.paused === true
        ? await ctx.db
            .select({ at: sql<Date>`clock_timestamp()`.mapWith(agentSubscriptions.createdAt) })
            .from(agentSubscriptions)
            .where(eq(agentSubscriptions.id, row.id))
        : [];
    let updated = await updateSubscription(
      ctx.db,
      row,
      {
        groups: changes.events,
        actions: changes.actions,
        changedFields: changes.changedFields,
        taskStatus: changes.taskStatus,
        instructions: changes.instructions,
        standing: changes.standing,
        paused: changes.paused,
        threadId: changes.threadId,
        rootMessagesOnly: changes.rootMessagesOnly,
      } satisfies SubscriptionChanges,
      "owner",
      clock?.at,
    );
    if (changes.taskVariant === null && previous && binding)
      updated = await clearTaskVariant(ctx, updated, binding);
    const rebind =
      condition && (changes.taskVariant !== undefined || updated.revision !== row.revision);
    if (rebind) {
      if (
        changes.taskVariant === undefined &&
        (binding?.disabledReason !== null || binding.subscriptionRevision !== row.revision)
      )
        throw new ValidationError(
          "Reselect the task workflow condition to authorize this subscription again.",
        );
      await requireTaskVariant(ctx, updated, condition);
      updated = await rebindTaskVariant(ctx, updated, condition, binding);
    }
    return (await subscriptionViews(ctx, [updated]))[0]!;
  });
}

export async function ownerDeleteSubscription(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  subscriptionId: string,
) {
  await deleteSubscription(db, await requireSubscription(db, identity, subscriptionId));
}

/**
 * The owner asks the agent to propose a starter set of subscriptions. A background turn in the
 * owner's direct conversation with the agent subscribes and replies there. itemId is null when the
 * same request in this minute already queued it.
 */
export async function requestSubscriptionReview(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  userAgentId: string,
  now = new Date(),
) {
  // A review is a turn: only a harness agent has one.
  const agent = await requireOwnedAgent(db, identity, userAgentId);
  if (!agent.enabled) throw new ValidationError("Turn the agent on first.");
  const ref = await ownedAgentRef(db, identity, agent.id, "harness");
  const direct = await createMessagingService(db, identity).createConversation({
    kind: "agent_dm",
    agentIds: [userAgentId],
  });
  const item = await admitSetupReview(db, ref, { conversationId: direct.id, threadId: null }, now);
  return { itemId: item?.id ?? null };
}
