import {
  eventGroupMeanings,
  eventGroups,
  type ActivityField,
  type EventGroup,
} from "@substrate/contracts/activity";
import {
  subscriptionLimits,
  subscriptionMachine,
  type CreatedSubscriptionScope,
} from "@substrate/contracts/agent-work";
import type { ExternalToolOutput } from "@substrate/contracts/external-assistants/tools";
import type { EntityType } from "@substrate/contracts/records";

import { displayTitle } from "../../../core/entities/header";
import { entities } from "../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import type { RepositoryContext } from "../../../core/repository-context";
import { ConflictError, AccessDeniedError, ValidationError } from "../../../errors";
import { inStates } from "../../agent-work/machine-sql";
import {
  conversationFilterRefused,
  conversationKindRefused,
} from "../../agent-work/subscriptions/subscriptions";
import { visibleConversations } from "../../messaging/access";
import { conversationDisplayName } from "../../messaging/display-name";
import { messagingConversations } from "../../messaging/schema";
import type { ExternalAssistantIdentity } from "../identity/repository";
import { externalSubscriptions } from "./subscriptions.schema";
import { and, count, eq, inArray, sql } from "drizzle-orm";

export type ExternalSubscriptionRow = typeof externalSubscriptions.$inferSelect;

/** The assistant whose subscriptions these are, acting with its owner's access. */
export type SubscribingAssistant = Pick<
  ExternalAssistantIdentity,
  "assistantId" | "userId" | "organizationId" | "actorEntityId"
>;

export interface NewExternalSubscription {
  scope: CreatedSubscriptionScope;
  /** The record of a record scope. For a container scope, a container or any record in it. */
  recordId?: string;
  recordTypes?: EntityType[];
  /** The channel or group of a conversation scope. */
  conversationId?: string;
  /** Left out: every group. A conversation scope takes none. */
  groups?: EventGroup[];
  changedFields?: ActivityField[];
  instructions: string;
}

export interface ExternalSubscriptionChanges {
  groups?: EventGroup[];
  changedFields?: ActivityField[];
  instructions?: string;
  paused?: boolean;
}

export const unknownSubscription =
  "You have no subscription with this ID. list_subscriptions shows your subscriptions.";
const ownerPauseRefused =
  "Your owner paused this subscription. Only your owner can resume it; ask them in a reply.";

const owner = (assistant: SubscribingAssistant) => ({
  userId: assistant.userId,
  organizationId: assistant.organizationId,
});

const sameSet = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every((value) => right.includes(value));

function checkTarget(input: NewExternalSubscription) {
  const needsRecord = input.scope === "record" || input.scope === "container";
  if (needsRecord !== (input.recordId !== undefined))
    throw new ValidationError(
      needsRecord ? "Name the record." : "Leave the record out for this scope.",
    );
  if ((input.scope === "type") !== (input.recordTypes !== undefined))
    throw new ValidationError(
      input.scope === "type"
        ? "Name the record types."
        : "Leave the record types out for this scope.",
    );
  const conversation = input.scope === "conversation";
  if (conversation !== (input.conversationId !== undefined))
    throw new ValidationError(
      conversation ? "Name the channel or group." : "Leave the conversation out for this scope.",
    );
  if (conversation && (input.groups !== undefined || input.changedFields !== undefined))
    throw new ValidationError(conversationFilterRefused);
}

/**
 * The channel or group of a conversation scope: in the assistant's workspace, and seen by its
 * owner, as for an agent's subscription.
 */
export async function requireScopeConversation(
  db: DatabaseExecutor,
  assistant: SubscribingAssistant,
  conversationId: string,
) {
  const [conversation] = await db
    .select({ kind: messagingConversations.kind })
    .from(messagingConversations)
    .where(
      and(
        eq(messagingConversations.id, conversationId),
        eq(messagingConversations.organizationId, assistant.organizationId),
        visibleConversations(db, owner(assistant)),
      ),
    );
  if (!conversation) throw new AccessDeniedError();
  if (conversation.kind !== "channel" && conversation.kind !== "group")
    throw new ValidationError(conversationKindRefused);
  return conversationId;
}

type Target = {
  scopeEntityId: string | null;
  scopeConversationId: string | null;
  entityTypes: EntityType[];
};

/**
 * What the subscription watches. The owner, through whose grants the assistant reads, must see it.
 */
async function targetOf(
  ctx: RepositoryContext,
  assistant: SubscribingAssistant,
  input: NewExternalSubscription,
): Promise<Target> {
  const entityTypes = [...new Set(input.recordTypes ?? [])];
  switch (input.scope) {
    case "record":
    case "container": {
      const { entity } = await ctx.requireAccess(input.recordId!, "view");
      return {
        scopeEntityId: input.scope === "container" ? entity.accessEntityId : entity.entityId,
        scopeConversationId: null,
        entityTypes,
      };
    }
    case "type":
      return { scopeEntityId: null, scopeConversationId: null, entityTypes };
    case "conversation":
      return {
        scopeEntityId: null,
        scopeConversationId: await requireScopeConversation(
          ctx.db,
          assistant,
          input.conversationId!,
        ),
        entityTypes,
      };
  }
}

async function existingSubscription(
  db: DatabaseExecutor,
  assistant: SubscribingAssistant,
  scope: CreatedSubscriptionScope,
  target: Target,
) {
  const { scopeEntityId, scopeConversationId } = target;
  const rows = await db
    .select()
    .from(externalSubscriptions)
    .where(
      and(
        eq(externalSubscriptions.assistantId, assistant.assistantId),
        eq(externalSubscriptions.scope, scope),
        scopeEntityId ? eq(externalSubscriptions.scopeEntityId, scopeEntityId) : undefined,
        scopeConversationId
          ? eq(externalSubscriptions.scopeConversationId, scopeConversationId)
          : undefined,
      ),
    );
  return rows.find(
    (row) => scopeEntityId || scopeConversationId || sameSet(row.entityTypes, target.entityTypes),
  );
}

/**
 * Creates a subscription, active at once. A subscription with the same assistant, scope and
 * target already exists: returns it unchanged, with created false. The assistant never includes
 * other agents' changes: only its owner may, as for an agent's subscription.
 */
export async function createExternalSubscription(
  ctx: RepositoryContext,
  assistant: SubscribingAssistant,
  input: NewExternalSubscription,
  now = new Date(),
): Promise<{ subscription: ExternalSubscriptionRow; created: boolean }> {
  const { db } = ctx;
  checkTarget(input);
  const target = await targetOf(ctx, assistant, input);
  const existing = await existingSubscription(db, assistant, input.scope, target);
  if (existing) return { subscription: existing, created: false };
  const [held] = await db
    .select({ count: count() })
    .from(externalSubscriptions)
    .where(eq(externalSubscriptions.assistantId, assistant.assistantId));
  if ((held?.count ?? 0) >= subscriptionLimits.perAgent)
    throw new ValidationError(
      `You have at most ${subscriptionLimits.perAgent} subscriptions. Remove one first with unsubscribe.`,
    );
  const conversation = input.scope === "conversation";
  const [row] = await db
    .insert(externalSubscriptions)
    .values({
      organizationId: assistant.organizationId,
      assistantId: assistant.assistantId,
      scope: input.scope,
      scopeEntityId: target.scopeEntityId,
      scopeConversationId: target.scopeConversationId,
      entityTypes: target.entityTypes,
      // A conversation scope has no group filter; the column needs one group.
      groups: conversation ? ["comments"] : [...new Set(input.groups ?? eventGroups)],
      changedFields: [...new Set(input.changedFields ?? [])],
      status: "active",
      instructions: input.instructions,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing()
    .returning();
  if (row) return { subscription: row, created: true };
  // A concurrent call created the same subscription.
  const raced = await existingSubscription(db, assistant, input.scope, target);
  if (!raced) throw new Error("The subscription was not saved.");
  return { subscription: raced, created: false };
}

/** Applies the supplied changes at once. Only the owner resumes what the owner paused. */
export async function updateExternalSubscription(
  db: DatabaseExecutor,
  row: ExternalSubscriptionRow,
  changes: ExternalSubscriptionChanges,
  now = new Date(),
) {
  if (
    row.scope === "conversation" &&
    (changes.groups !== undefined || changes.changedFields !== undefined)
  )
    throw new ValidationError(conversationFilterRefused);
  const values: Partial<typeof externalSubscriptions.$inferInsert> = { updatedAt: now };
  if (changes.instructions !== undefined) values.instructions = changes.instructions;
  if (changes.groups) values.groups = [...new Set(changes.groups)];
  if (changes.changedFields) values.changedFields = [...new Set(changes.changedFields)];
  let event: "pause" | "resume" | null = null;
  if (changes.paused === true && row.status === "active") {
    event = "pause";
    values.status = subscriptionMachine.events.pause.to;
    values.pauseReason = "agent";
  }
  if (changes.paused === false && row.status === "paused") {
    if (row.pauseReason === "owner") throw new ValidationError(ownerPauseRefused);
    event = "resume";
    values.status = subscriptionMachine.events.resume.to;
    values.pauseReason = null;
  }
  const [updated] = await db
    .update(externalSubscriptions)
    .set(values)
    .where(
      and(
        eq(externalSubscriptions.id, row.id),
        event ? inStates(externalSubscriptions.status, subscriptionMachine.from(event)) : undefined,
      ),
    )
    .returning();
  if (!updated) throw new ConflictError("The subscription changed. Try again.");
  return updated;
}

/** Deletes the subscription. The items it created stay in the inbox. */
export async function deleteExternalSubscription(
  db: DatabaseExecutor,
  row: ExternalSubscriptionRow,
) {
  await db.delete(externalSubscriptions).where(eq(externalSubscriptions.id, row.id));
}

/** A subscription of the assistant, or a ValidationError that says where to find its IDs. */
export async function requireExternalSubscription(
  db: DatabaseExecutor,
  assistant: SubscribingAssistant,
  subscriptionId: string,
) {
  const [row] = await db
    .select()
    .from(externalSubscriptions)
    .where(
      and(
        eq(externalSubscriptions.id, subscriptionId),
        eq(externalSubscriptions.assistantId, assistant.assistantId),
      ),
    );
  if (!row) throw new ValidationError(unknownSubscription);
  return row;
}

export type ExternalSubscriptionView = ExternalToolOutput<"update_subscription">;

/**
 * Subscriptions as the assistant's tools show them. The scope record or conversation keeps its ID
 * and type; its title is null when the assistant cannot open it now. At most one read for the
 * records and one for the conversations.
 */
export async function externalSubscriptionViews(
  ctx: RepositoryContext,
  assistant: SubscribingAssistant,
  rows: readonly ExternalSubscriptionRow[],
): Promise<ExternalSubscriptionView[]> {
  const { db } = ctx;
  const recordIds = [...new Set(rows.flatMap((row) => row.scopeEntityId ?? []))];
  const conversationIds = [...new Set(rows.flatMap((row) => row.scopeConversationId ?? []))];
  const records = recordIds.length
    ? await db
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
            eq(entities.organizationId, assistant.organizationId),
            inArray(entities.entityId, recordIds),
          ),
        )
    : [];
  const conversations = conversationIds.length
    ? await db
        .select({
          id: messagingConversations.id,
          kind: sql<"channel" | "group">`${messagingConversations.kind}`,
          name: sql<
            string | null
          >`CASE WHEN ${visibleConversations(db, owner(assistant))} THEN ${conversationDisplayName(
            db,
            { userId: assistant.userId, excludeActorId: assistant.actorEntityId },
          )} END`,
        })
        .from(messagingConversations)
        .where(
          and(
            eq(messagingConversations.organizationId, assistant.organizationId),
            inArray(messagingConversations.id, conversationIds),
          ),
        )
    : [];
  const recordOf = new Map(records.map((record) => [record.id, record]));
  const conversationOf = new Map(conversations.map((found) => [found.id, found]));
  return rows.map((row) => {
    const record = row.scopeEntityId ? recordOf.get(row.scopeEntityId) : undefined;
    const conversation = row.scopeConversationId
      ? conversationOf.get(row.scopeConversationId)
      : undefined;
    // A conversation subscription hears every message; it has no kinds of events.
    const kinds: readonly EventGroup[] = row.scope === "conversation" ? [] : eventGroups;
    return {
      subscriptionId: row.id,
      scope: row.scope,
      record: record ? { recordId: record.id, type: record.entityType, title: record.title } : null,
      conversation: conversation
        ? { conversationId: conversation.id, kind: conversation.kind, name: conversation.name }
        : null,
      recordTypes: row.entityTypes,
      events: row.groups.filter((group) => kinds.includes(group)),
      notDelivered: kinds.flatMap((group) =>
        row.groups.includes(group) ? [] : [`${group}: ${eventGroupMeanings[group]}`],
      ),
      changedFields: row.changedFields,
      includeAgents: row.includeAgents,
      paused: row.status === "paused",
      pauseReason: row.pauseReason,
      instructions: row.instructions,
      lastEventAt: row.lastEventAt?.toISOString() ?? null,
      eventsMatched: row.eventsMatched,
    };
  });
}
