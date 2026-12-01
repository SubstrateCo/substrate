import { activityFields, type ActivityField } from "../activity/activity.ts";
import { eventGroups, type EventGroup } from "../activity/groups.ts";
import { entityTypes, type EntityType } from "../records/registry.ts";
import { organizationId } from "../workspace.ts";
import { z } from "zod";

const id = z.uuid();

/**
 * record: one record. container: a record's access container and everything in it. type: every
 * record of the listed types. responsible: the records the agent is responsible for; the system
 * keeps one per agent.
 */
export const subscriptionScopes = ["record", "container", "type", "responsible"] as const;
export type SubscriptionScope = (typeof subscriptionScopes)[number];
/** The scopes a person or an agent creates. */
export const createdSubscriptionScopes = ["record", "container", "type"] as const;

/** What a subscription's turns may do, from least to most. */
export const subscriptionLevels = ["observe", "report", "propose", "act"] as const;
export type SubscriptionLevel = (typeof subscriptionLevels)[number];

/** A subscription is active from its creation; there is no approval. */
export const subscriptionStatuses = ["active", "paused"] as const;
export type SubscriptionStatus = (typeof subscriptionStatuses)[number];

/** system: the one `responsible` subscription the server keeps per agent. */
export const subscriptionCreators = ["agent", "owner", "system"] as const;
export type SubscriptionCreator = (typeof subscriptionCreators)[number];

/** The levels an agent may choose itself. Only the owner raises a level above these. */
export const agentSubscriptionLevels = ["observe", "report"] as const;

/** quiet: the server paused it because its turns kept ending silently. */
export const subscriptionPauseReasons = ["owner", "agent", "quiet"] as const;
export type SubscriptionPauseReason = (typeof subscriptionPauseReasons)[number];

export const subscriptionLimits = {
  perAgent: 50,
  instructions: 2000,
  notes: 4000,
  /** Activity or message IDs one subscription_event item lists. More are counted, not listed. */
  eventIds: 50,
  /** Subscription turns one agent starts in any budget window. */
  dailyTurns: 100,
} as const;

const minute = 60_000;

/** How matched events become turns. The minimum interval delays a turn; it never drops events. */
export const subscriptionTiming = {
  /** A new event moves the item's start this far ahead, up to the batch deadline. */
  debounceMs: minute,
  /** The latest start after the batch's first event, unless the minimum interval is later. */
  batchWindowMs: 5 * minute,
  minIntervalMs: {
    record: 2 * minute,
    responsible: 2 * minute,
    container: 10 * minute,
    type: 30 * minute,
  } satisfies Record<SubscriptionScope, number>,
  budgetWindowMs: 24 * 60 * minute,
} as const;

/** The automatic pause and demotion rules. */
export const subscriptionNoise = {
  /** Finished report+ turns in a row that ended silent before the subscription pauses. */
  quietTurns: 10,
  /** Decided proposals in a row that the owner declined before the level drops one step. */
  declinedProposals: 3,
} as const;

export const subscriptionLevelRank = (level: SubscriptionLevel) =>
  subscriptionLevels.indexOf(level);

export const subscriptionLevelAtLeast = (level: SubscriptionLevel, minimum: SubscriptionLevel) =>
  subscriptionLevelRank(level) >= subscriptionLevelRank(minimum);

/** The level one step down after declined proposals, or null when no proposal is possible. */
export function demotedSubscriptionLevel(level: SubscriptionLevel): SubscriptionLevel | null {
  if (level === "act") return "propose";
  if (level === "propose") return "report";
  return null;
}

/** One line per level, for the turn's item and for tool errors. */
export const subscriptionLevelRules = {
  observe:
    "Read only: do not reply and do not change records. You may update this subscription's notes.",
  report: "Read, and reply to this subscription's destination. Do not change records.",
  propose:
    "Read, and reply to this subscription's destination. Every record change waits for your owner's approval.",
  act: "Read, reply and change records as in other background work.",
} as const satisfies Record<SubscriptionLevel, string>;

const groups = z.array(z.enum(eventGroups)).min(1).max(eventGroups.length);
const changedFields = z.array(z.enum(activityFields)).max(activityFields.length);
const recordTypes = z.array(z.enum(entityTypes)).min(1).max(entityTypes.length);
const instructions = z.string().trim().min(1).max(subscriptionLimits.instructions);

/** Field schemas for the agent tools and the owner API. */
export const subscriptionFields = {
  groups,
  changedFields,
  entityTypes: recordTypes,
  includeAgents: z.boolean(),
  level: z.enum(subscriptionLevels),
  instructions,
  notes: z.string().max(subscriptionLimits.notes),
};

export interface SubscriptionFigures {
  turns: number;
  replies: number;
  silentTurns: number;
  proposalsApproved: number;
  proposalsDeclined: number;
  eventsMatched: number;
  eventsSkipped: number;
}

/** A subscription as its owner and its agent see it. */
export interface SubscriptionView {
  id: string;
  userAgentId: string;
  scope: SubscriptionScope;
  /** The record or container of a record or container scope. Title null: the owner can't open it. */
  scopeRecord: { id: string; entityType: EntityType; title: string | null } | null;
  /** The record types of a type scope; empty otherwise. */
  entityTypes: EntityType[];
  groups: EventGroup[];
  changedFields: ActivityField[];
  includeAgents: boolean;
  level: SubscriptionLevel;
  status: SubscriptionStatus;
  pauseReason: SubscriptionPauseReason | null;
  createdBy: SubscriptionCreator;
  instructions: string;
  notes: string;
  destination: { conversationId: string; threadId: string | null };
  /** Last 30 days, except the event counts, which are totals. */
  figures: SubscriptionFigures;
  lastEventAt: string | null;
  lastFiredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

const scopeTarget = {
  scope: z.enum(createdSubscriptionScopes),
  /** The record of a record scope, or the container of a container scope. */
  recordId: id.optional(),
  recordTypes: recordTypes.optional(),
};

function checkTarget(
  value: { scope: SubscriptionScope; recordId?: string; recordTypes?: EntityType[] },
  context: z.core.$RefinementCtx,
) {
  const needsRecord = value.scope === "record" || value.scope === "container";
  if (needsRecord !== (value.recordId !== undefined))
    context.addIssue({
      code: "custom",
      path: ["recordId"],
      message: needsRecord ? "Name the record." : "Leave recordId out for this scope.",
    });
  if ((value.scope === "type") !== (value.recordTypes !== undefined))
    context.addIssue({
      code: "custom",
      path: ["recordTypes"],
      message:
        value.scope === "type" ? "Name the record types." : "Leave recordTypes out for this scope.",
    });
}

/** GET /agent-work/subscriptions */
export const listSubscriptionsInput = z.strictObject({ organizationId, userAgentId: id });
/** POST /agent-work/subscriptions */
export const ownerCreateSubscriptionInput = z
  .strictObject({
    organizationId,
    userAgentId: id,
    ...scopeTarget,
    events: groups.optional(),
    changedFields: changedFields.optional(),
    includeAgents: z.boolean().optional(),
    instructions,
    level: z.enum(subscriptionLevels).optional(),
  })
  .superRefine(checkTarget);
/** PATCH /agent-work/subscriptions/:id. Any field, including the level up or down. */
export const ownerUpdateSubscriptionInput = z.strictObject({
  organizationId,
  changes: z
    .strictObject({
      level: z.enum(subscriptionLevels),
      events: groups,
      changedFields,
      instructions,
      paused: z.boolean(),
      includeAgents: z.boolean(),
    })
    .partial()
    .refine((value) => Object.keys(value).length > 0, "Supply at least one change"),
});
/** DELETE /agent-work/subscriptions/:id */
export const ownerDeleteSubscriptionInput = z.strictObject({ organizationId });
/** POST /agent-work/subscriptions/review: the agent proposes a starter set. */
export const requestSubscriptionReviewInput = z.strictObject({ organizationId, userAgentId: id });
export const subscriptionParams = z.strictObject({ id });

export type OwnerCreateSubscriptionInput = z.output<typeof ownerCreateSubscriptionInput>;
export type OwnerUpdateSubscriptionInput = z.output<typeof ownerUpdateSubscriptionInput>;
