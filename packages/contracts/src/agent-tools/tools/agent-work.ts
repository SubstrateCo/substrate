import { activityFields } from "../../activity/activity.ts";
import { eventGroups } from "../../activity/groups.ts";
import { routineFields } from "../../agent-work/routines/routines.ts";
import { turnOutcomes, turnStatuses } from "../../agent-work/sessions/turns.ts";
import { agentSessionKinds } from "../../agent-work/sessions/wakes.ts";
import {
  createdSubscriptionScopes,
  subscriptionConversationKinds,
  subscriptionCreators,
  subscriptionFields,
  subscriptionPauseReasons,
  subscriptionScopes,
} from "../../agent-work/subscriptions.ts";
import { entityTypes } from "../../records/registry.ts";
import { taskStatusValues } from "../../tasks/status.ts";
import { id, page, pageInput, requestId, timestamp } from "./shared.ts";
import { z } from "zod";

const conversationPlace = z.object({ conversationId: id, threadId: id.nullable() });
const place = conversationPlace
  .strict()
  .nullable()
  .describe(
    "Where each run posts: a conversation your owner can see, and optionally the root message of a thread in it. Null posts in your owner's direct message with you.",
  );

const routineInput = {
  name: routineFields.name,
  prompt: routineFields.prompt.describe(
    "What to do on each run. It reaches you as a routine item in a background turn.",
  ),
  cron: routineFields.cron.describe(
    'Five fields: minute hour day-of-month month day-of-week, such as "0 9 * * 1-5".',
  ),
  timezone: routineFields.timezone.describe(
    "An IANA time zone, such as Europe/Berlin. Use the turn's timezone unless your owner names another.",
  ),
  enabled: routineFields.enabled.describe(
    "False pauses future prompt delivery without cancelling queued or running work.",
  ),
  expiresAt: routineFields.expiresAt.describe(
    "Exclusive deadline as an ISO timestamp with offset, or null for no deadline. No new prompt is queued at or after this instant; admitted work can finish. For a duration, such as \"for the next two days\", add the duration to the turn's time exactly, and leave maxRuns out. Through a date or month means midnight of the following day or month in the routine's timezone.",
  ),
  maxRuns: routineFields.maxRuns.describe(
    "Maximum total runs started, or null for unlimited. Queued prompts reserve the remaining runs. Set it only when your owner names a number of runs, not for a duration. Failed runs count; retries of the same turn do not. Pausing and edits never reset the count. Limits stop future prompt delivery, not admitted work.",
  ),
  destination: place,
};
const routine = z.object({
  routineId: id,
  name: z.string(),
  prompt: z.string(),
  cron: z.string(),
  timezone: z.string(),
  enabled: z.boolean(),
  pauseReason: z.enum(["owner", "agent"]).nullable(),
  expiresAt: timestamp.nullable(),
  maxRuns: z.number().int().positive().nullable(),
  runsStarted: z.number().int().nonnegative(),
  destination: conversationPlace,
  approved: z
    .boolean()
    .describe("Whether this revision is authorized to run. Stored pending plans remain pending."),
  approval: z.object({
    status: z.enum(["pending", "approved"]),
    revision: z.number().int().positive(),
  }),
  nextFireAt: timestamp.nullable(),
  lastFiredAt: timestamp.nullable(),
});

const count = z.number().int().nonnegative();
const subscription = z.object({
  subscriptionId: id,
  scope: z.enum(subscriptionScopes),
  record: z
    .object({ recordId: id, type: z.enum(entityTypes), title: z.string().nullable() })
    .nullable()
    .describe(
      "The record of a record scope, or the container of a container scope. title is null when your owner can no longer open it.",
    ),
  conversation: z
    .object({
      conversationId: id,
      kind: z.enum(subscriptionConversationKinds),
      name: z.string().nullable(),
    })
    .nullable()
    .describe(
      "The channel or group of a conversation scope. name is null when your owner can no longer open it.",
    ),
  threadId: id
    .nullable()
    .describe(
      "The watched root message. Null: the whole conversation. Not the report destination.",
    ),
  rootMessagesOnly: z
    .boolean()
    .describe(
      "For whole-conversation watches: true delivers only top-level root messages and skips thread replies.",
    ),
  recordTypes: z.array(z.enum(entityTypes)),
  events: z.array(z.enum(eventGroups)),
  notDelivered: z
    .array(z.string())
    .describe(
      "The kinds of record events that this subscription's filter leaves out, in words. Compare them with the instructions: when the instructions need one of them, add its kind to events with update_subscriptions. Empty for a conversation scope, which has no kinds.",
    ),
  changedFields: z.array(z.enum(activityFields)),
  actions: subscriptionFields.actions.optional(),
  paused: z.boolean(),
  pauseReason: z
    .enum(subscriptionPauseReasons)
    .nullable()
    .describe(
      "owner: only your owner can resume it. quiet: the server paused it because its turns kept ending without a reply.",
    ),
  createdBy: z.enum(subscriptionCreators),
  stopOnCompletion: z.boolean(),
  standing: z.boolean(),
  taskStatus: z.enum(taskStatusValues).nullable(),
  expiresAt: timestamp
    .nullable()
    .describe(
      "Automatic thread follows expire at this time unless a human replies in the thread. Null: a persistent subscription. Pause automatic follows instead of deleting them when your owner asks you to stop following.",
    ),
  instructions: z.string(),
  destination: conversationPlace
    .nullable()
    .describe(
      "Where replies without a target go for this subscription. Null for an external assistant: events go to its inbox.",
    ),
  figures: z
    .object({
      turns: count,
      replies: count,
      silentTurns: count,
      proposalsApproved: count,
      proposalsDeclined: count,
      eventsMatched: count,
      eventsSkipped: count,
    })
    .describe("The last 30 days. eventsMatched and eventsSkipped count since creation."),
  lastEventAt: timestamp.nullable(),
  lastFiredAt: timestamp.nullable(),
});

const subscriptionFilter = {
  events: subscriptionFields.groups.describe(
    "Kinds of events: lifecycle (created, archived, restored), responsibility (who is responsible changed), progress (status or stage changed), content (fields edited), related (links, follow-ups and related items changed), comments (messages in the record's discussion). The list replaces the whole list. Not for a conversation scope.",
  ),
  changedFields: subscriptionFields.changedFields.describe(
    "Only content events that changed one of these fields reach you. Empty: every content event. The list replaces the whole list. Not for a conversation scope.",
  ),
  instructions: subscriptionFields.instructions.describe(
    "What to look for and what to do when events arrive, in your owner's words where possible. You read it with every batch of events.",
  ),
};

/**
 * Tools that manage the agent's own routines and wakes. They change only the agent's own
 * work, so authorized changes do not wait for a separate approval.
 */
const singleAgentWorkTools = {
  list_my_work: {
    title: "List my work",
    description:
      "Finished work across all sessions, newest first. One query for recent work; use since only for an explicit cutoff. Inaccessible places and outputs are hidden.",
    readOnly: true,
    input: z.object({ ...pageInput, since: timestamp.optional() }).strict(),
    output: page(
      z.object({
        turnId: id,
        time: timestamp,
        sessionKind: z.enum(agentSessionKinds),
        status: z.enum(turnStatuses),
        outcome: z.enum(turnOutcomes).nullable(),
        place: conversationPlace.optional(),
        outputs: z.array(
          z.discriminatedUnion("kind", [
            z.object({
              kind: z.literal("message"),
              id,
              conversationId: id,
              threadId: id.nullable(),
              createdAt: timestamp,
            }),
            z.object({
              kind: z.literal("record"),
              id,
              entityType: z.enum(entityTypes),
              createdAt: timestamp,
            }),
            z.object({ kind: z.literal("request"), id, createdAt: timestamp }),
          ]),
        ),
      }),
    ),
  },
  wake_me: {
    title: "Wake me",
    description:
      'Wake yourself once at a later time, to check on something or follow up. Use it for "check back in two hours" or "look again tomorrow morning". At that time a background turn starts where this turn works, with your note. It needs no approval. Set afterMinutes or at, not both. For work that repeats, use a routine. At most 10 wakes wait at a time.',
    readOnly: false,
    idempotent: true,
    ownWork: true,
    input: z
      .object({
        requestId,
        afterMinutes: z
          .number()
          .int()
          .min(1)
          .max(43_200)
          .optional()
          .describe("Minutes from now, 1 to 43200 (30 days). Use it for a delay."),
        at: timestamp
          .optional()
          .describe(
            "The instant to wake, as an ISO timestamp with offset. Use it for a clock time, and compute it from the turn's local_time. At least 1 minute and at most 30 days ahead.",
          ),
        note: z
          .string()
          .trim()
          .min(1)
          .max(2000)
          .describe(
            "What to check and why, with the IDs you will need. You read only this note when you wake.",
          ),
      })
      .strict(),
    output: z.object({ wakeId: id, at: timestamp, note: z.string() }),
  },
  list_scheduled_work: {
    title: "List scheduled work",
    description:
      "List your routines and waiting wakes. kind defaults to all; routine returns only routines, wake only wakes. Results use separate routines and wakes arrays; an unrequested array is omitted. Routines start background turns and post to their destinations. Wakes are listed soonest first and exclude those that already ran or were cancelled.",
    readOnly: true,
    input: z.strictObject({ kind: z.enum(["routine", "wake", "all"]).default("all") }),
    output: z.object({
      routines: z.array(routine).optional(),
      wakes: z
        .array(z.object({ wakeId: id, at: timestamp, note: z.string(), createdAt: timestamp }))
        .optional(),
    }),
  },
  cancel_wake: {
    title: "Cancel wake",
    description: "Cancel a wake that has not run yet, when its check is no longer needed.",
    readOnly: false,
    ownWork: true,
    input: z.object({ wakeId: id }).strict(),
    output: z.object({ cancelled: z.literal(true) }),
  },
  create_routine: {
    title: "Create routine",
    description:
      "Create authorized scheduled work. It runs from its next scheduled time without a second approval. Check list_scheduled_work with kind routine first so you do not create a duplicate.",
    readOnly: false,
    input: z
      .object({
        ...routineInput,
        enabled: routineInput.enabled.default(true),
        destination: routineInput.destination.default(null),
      })
      .strict(),
    output: routine,
  },
  update_routine: {
    title: "Update routine",
    description:
      "Apply authorized changes to future prompt deliveries without reapproval. Queued and running work keeps its original prompt and destination. Set expiresAt or maxRuns to null to remove that limit; omitted limits stay unchanged. Run counts never reset. Use enabled to pause or resume. Resume an owner pause only on a new owner request; you may resume your own pauses.",
    readOnly: false,
    destructive: true,
    input: z
      .object({
        routineId: id,
        changes: z
          .object(routineInput)
          .partial()
          .strict()
          .refine((value) => Object.keys(value).length > 0, "Supply at least one change"),
      })
      .strict(),
    output: routine,
  },
  delete_routine: {
    title: "Delete routine",
    description:
      "Delete one of your routines to stop future prompt deliveries. Queued and running work continues under its normal work controls.",
    readOnly: false,
    destructive: true,
    input: z.object({ routineId: id }).strict(),
    output: z.object({ deleted: z.literal(true) }),
  },
  create_subscriptions: {
    title: "Subscribe",
    description:
      'Watch changes. For inferred interest from status questions, require a live "Owner asked about" note naming this target and an earlier check. Search hits and teammate updates do not count. Omit destination for private reports. Cover each role responsibility: use container for a whole project and record for individual matches elsewhere. type covers all readable recordTypes. conversation watches a requested channel or group; threadId limits it to one thread. Duplicate targets return the existing watch unchanged.',
    readOnly: false,
    idempotent: true,
    ownWork: true,
    input: z
      .object({
        requestId,
        scope: z.enum(createdSubscriptionScopes),
        stopOnCompletion: z
          .boolean()
          .optional()
          .describe(
            "Set true for a task watched because of repeated status questions. Stops after the completion report; no reopening alerts. Requires progress events. No separate approval needed.",
          ),
        recordId: id
          .optional()
          .describe("The record, for scope record or container. Leave it out for other scopes."),
        recordTypes: subscriptionFields.entityTypes
          .optional()
          .describe("The record types, for scope type only."),
        conversationId: id
          .optional()
          .describe(
            "The channel or group, for scope conversation only. Direct messages and record discussions cannot be watched.",
          ),
        threadId: id
          .optional()
          .describe(
            "For scope conversation only: watch this root message and its replies. Omitted: the whole conversation. This is not destination.threadId.",
          ),
        rootMessagesOnly: z
          .boolean()
          .optional()
          .describe(
            "For whole-conversation watches only (no threadId): true delivers only new top-level root messages and skips thread replies.",
          ),
        events: subscriptionFilter.events
          .optional()
          .describe("Left out: every kind of event. Not for a conversation scope."),
        changedFields: subscriptionFilter.changedFields.optional(),
        actions: subscriptionFields.actions
          .min(1)
          .optional()
          .describe(
            "Limit a record or container watch to these actions. Use events ['content'] and omit changedFields. See the app guide for the target.",
          ),
        instructions: subscriptionFilter.instructions,
        destination: conversationPlace
          .strict()
          .optional()
          .describe(
            "Where this subscription reports. Set conversationId and the root threadId when your owner wants replies in that thread. threadId null starts a report thread in that conversation. Omitted: the owner's request thread in your DM, or your DM when there is no such thread. This does not filter which messages you watch.",
          ),
      })
      .strict(),
    output: subscription.extend({
      created: z
        .boolean()
        .describe("false: you already had this subscription. It is returned unchanged."),
    }),
    targets: [
      { field: "recordId", access: "view", type: entityTypes },
      { field: "conversationId", access: "conversation" },
      { field: "threadId", access: "message" },
      { field: "destination.conversationId", access: "conversation" },
      { field: "destination.threadId", access: "message" },
    ],
  },
  update_subscriptions: {
    title: "Update subscription",
    description:
      "Apply authorized watch changes. Set events or changedFields to filter noise; conversation watches take neither. Standing instructions, status conditions and destinations need a current owner request. Revising clears stopOnCompletion. Resume an owner pause only on a new owner request.",
    readOnly: false,
    idempotent: true,
    ownWork: true,
    input: z
      .object({
        requestId,
        subscriptionId: id,
        instructions: subscriptionFilter.instructions.optional(),
        events: subscriptionFilter.events.optional(),
        changedFields: subscriptionFilter.changedFields.optional(),
        actions: subscriptionFields.actions
          .optional()
          .describe(
            "Replace the action filter. Use only content events without changedFields. An empty list clears the filter.",
          ),
        threadId: id
          .nullable()
          .optional()
          .describe(
            "For a conversation subscription only. Root message ID: watch that thread. Null: the whole conversation. Omitted: unchanged.",
          ),
        rootMessagesOnly: z
          .boolean()
          .optional()
          .describe(
            "For a whole-conversation subscription only (threadId null): true delivers only top-level root messages and skips thread replies.",
          ),
        paused: z.boolean().optional(),
        taskStatus: z.enum(taskStatusValues).nullable().optional(),
        destination: conversationPlace.strict().nullable().optional(),
      })
      .strict(),
    output: subscription,
    targets: [
      { field: "threadId", access: "message" },
      { field: "destination.conversationId", access: "conversation" },
      { field: "destination.threadId", access: "message" },
    ],
  },
  delete_subscriptions: {
    title: "Unsubscribe",
    description:
      "Remove an obsolete watch. An owner-paused watch requires a new owner request to delete. Queued events drop; completed work stays.",
    readOnly: false,
    destructive: true,
    idempotent: true,
    ownWork: true,
    input: z.object({ requestId, subscriptionId: id }).strict(),
    output: z.object({ deleted: z.literal(true) }),
  },
  list_subscriptions: {
    title: "List subscriptions",
    description:
      "List your subscriptions, newest first, with status and figures for the last 30 days. Check it before you subscribe and when you review your subscriptions.",
    readOnly: true,
    input: z.object(pageInput).strict(),
    output: page(subscription),
  },
} as const;

export const agentWorkTools = {
  ...singleAgentWorkTools,
  create_subscriptions: {
    ...singleAgentWorkTools.create_subscriptions,
    description: `${singleAgentWorkTools.create_subscriptions.description} Supply records (1–50). The batch is atomic and returns records in input order. Do not repeat a target in the batch.`,
    input: z
      .object({
        requestId,
        records: z
          .array(singleAgentWorkTools.create_subscriptions.input.omit({ requestId: true }))
          .min(1)
          .max(50),
      })
      .strict(),
    output: z.object({ records: z.array(singleAgentWorkTools.create_subscriptions.output) }),
    targets: singleAgentWorkTools.create_subscriptions.targets.map((target) => ({
      ...target,
      field: `records[].${target.field}`,
    })),
  },
  update_subscriptions: {
    ...singleAgentWorkTools.update_subscriptions,
    description: `${singleAgentWorkTools.update_subscriptions.description} Supply updates (1–50), each with recordId (the subscription ID) and changes. The batch is atomic and returns records in input order. Supply each subscription once.`,
    input: z
      .object({
        requestId,
        updates: z
          .array(
            z
              .object({
                recordId: id.describe("The subscriptionId from list_subscriptions."),
                changes: singleAgentWorkTools.update_subscriptions.input.omit({
                  requestId: true,
                  subscriptionId: true,
                }),
              })
              .strict(),
          )
          .min(1)
          .max(50),
      })
      .strict(),
    output: z.object({ records: z.array(singleAgentWorkTools.update_subscriptions.output) }),
    targets: singleAgentWorkTools.update_subscriptions.targets.map((target) => ({
      ...target,
      field: `updates[].changes.${target.field}`,
    })),
  },
  delete_subscriptions: {
    ...singleAgentWorkTools.delete_subscriptions,
    description: `${singleAgentWorkTools.delete_subscriptions.description} Supply recordIds (1–50 subscription IDs), each once. The batch is atomic and returns records in input order.`,
    input: z.object({ requestId, recordIds: z.array(id).min(1).max(50) }).strict(),
    output: z.object({
      records: z.array(z.object({ subscriptionId: id, deleted: z.literal(true) })),
    }),
  },
} as const;
