import { activityFields } from "../../activity/activity.ts";
import { eventGroups } from "../../activity/groups.ts";
import { routineFields } from "../../agent-work/routines/routines.ts";
import { turnOutcomes, turnStatuses } from "../../agent-work/sessions/turns.ts";
import { agentSessionKinds } from "../../agent-work/sessions/wakes.ts";
import {
  createdSubscriptionScopes,
  subscriptionCreators,
  subscriptionFields,
  subscriptionPauseReasons,
  subscriptionScopes,
} from "../../agent-work/subscriptions.ts";
import { entityTypes } from "../../records/registry.ts";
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
  enabled: routineFields.enabled.describe("False pauses the routine without deleting it."),
  expiresAt: routineFields.expiresAt.describe(
    "Exclusive deadline as an ISO timestamp with offset, or null for no deadline. No new run starts at or after this instant. For a duration, such as \"for the next two days\", add the duration to the turn's time exactly, and leave maxRuns out. Through a date or month means midnight of the following day or month in the routine's timezone.",
  ),
  maxRuns: routineFields.maxRuns.describe(
    "Maximum total runs started, or null for unlimited. Set it only when your owner names a number of runs, not for a duration. Failed runs count; retries of the same turn do not. Pausing and edits never reset the count. With expiresAt, the first limit reached ends the routine.",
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
  expiresAt: timestamp.nullable(),
  maxRuns: z.number().int().positive().nullable(),
  runsStarted: z.number().int().nonnegative(),
  destination: conversationPlace,
  approved: z
    .boolean()
    .describe("Whether your owner approved this version. Routines run only when approved."),
  approval: z.object({
    status: z.enum(["pending", "approved"]),
    revision: z.number().int().positive(),
    url: z
      .string()
      .describe(
        "Verified in-app destination for this routine revision. When pending, include it in reply as [Open approval](url). Use the returned URL unchanged; never invent one. Opening it does not approve anything. Refresh stale status with list_routines.",
      ),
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
    .object({ conversationId: id, kind: z.enum(["channel", "group"]), name: z.string().nullable() })
    .nullable()
    .describe(
      "The channel or group of a conversation scope. name is null when your owner can no longer open it.",
    ),
  threadId: id
    .nullable()
    .describe(
      "The watched root message. Null: the whole conversation. Not the report destination.",
    ),
  recordTypes: z.array(z.enum(entityTypes)),
  events: z.array(z.enum(eventGroups)),
  notDelivered: z
    .array(z.string())
    .describe(
      "The kinds of record events that this subscription's filter leaves out, in words. Compare them with the instructions: when the instructions need one of them, add its kind to events with update_subscription. Empty for a conversation scope, which has no kinds.",
    ),
  changedFields: z.array(z.enum(activityFields)),
  includeAgents: z
    .boolean()
    .describe(
      "Whether changes and messages made by other agents reach you. Only your owner sets it.",
    ),
  paused: z.boolean(),
  pauseReason: z
    .enum(subscriptionPauseReasons)
    .nullable()
    .describe(
      "owner: only your owner can resume it. quiet: the server paused it because its turns kept ending without a reply.",
    ),
  createdBy: z.enum(subscriptionCreators),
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
 * work, so they never wait for approval. Routine changes run only in interactive turns.
 */
export const agentWorkTools = {
  list_my_work: {
    agentOnly: true,
    title: "List my work",
    description:
      "See your finished turns across all your sessions, newest first, with their outcomes and outputs. Places and outputs your owner can no longer open are hidden. Use since to limit the history.",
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
    agentOnly: true,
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
  list_wakes: {
    agentOnly: true,
    title: "List wakes",
    description: "List the wakes you set that have not run yet, soonest first.",
    readOnly: true,
    input: z.object({}).strict(),
    output: z.object({
      items: z.array(
        z.object({ wakeId: id, at: timestamp, note: z.string(), createdAt: timestamp }),
      ),
    }),
  },
  cancel_wake: {
    agentOnly: true,
    title: "Cancel wake",
    description: "Cancel a wake that has not run yet, when its check is no longer needed.",
    readOnly: false,
    ownWork: true,
    input: z.object({ wakeId: id }).strict(),
    output: z.object({ cancelled: z.literal(true) }),
  },
  list_routines: {
    agentOnly: true,
    title: "List routines",
    description:
      "List your routines: scheduled work that starts a background turn and posts to the routine's destination.",
    readOnly: true,
    input: z.object({}).strict(),
    output: z.object({ items: z.array(routine) }),
  },
  create_routine: {
    agentOnly: true,
    title: "Create routine",
    description:
      "Create a routine for scheduled work. It runs from its next scheduled time once your owner approves it. Include the returned approval.url in your reply as [Open approval](url), unchanged. Check list_routines first so you do not create a duplicate. Interactive turns only.",
    readOnly: false,
    liveTurnOnly: true,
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
    agentOnly: true,
    title: "Update routine",
    description:
      "Change only the fields you supply. Changes apply from the next run; changes to instructions, schedule, limits or destination wait for your owner's approval. Set expiresAt or maxRuns to null to remove that limit; omitted limits stay unchanged. Run counts never reset. When approval.status is pending, include the returned approval.url in your reply as [Open approval](url), unchanged. Use enabled to pause or resume. Interactive turns only.",
    readOnly: false,
    destructive: true,
    liveTurnOnly: true,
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
    agentOnly: true,
    title: "Delete routine",
    description:
      "Delete one of your routines. Its future runs stop and a queued run is dropped. Work it already did stays. Interactive turns only.",
    readOnly: false,
    destructive: true,
    liveTurnOnly: true,
    input: z.object({ routineId: id }).strict(),
    output: z.object({ deleted: z.literal(true) }),
  },
  subscribe: {
    agentOnly: true,
    title: "Subscribe",
    description:
      "Hear about changes to records, or new messages in a channel or group: matching events reach you later as background turns. Use it when your owner asks you to keep an eye on, watch or follow something, and on your own when your owner asks about the same record again. scope record: one record. container: the record and every record inside it. type: every record of recordTypes that your owner can open. conversation: new messages in conversationId; set threadId to watch only that root and its replies, otherwise watch the whole channel or group. People match, and other agents only when your owner includes them; find the conversation with list_conversations. A message that already reaches you as your owner's mention does not come again. Read listed messages with read_thread. It is active at once and needs no approval. Each batch of events starts a background turn where you act on your instructions as in other background work. When your owner asks for findings in a particular thread, set destination to that conversation and root message; destination does not filter what you watch. Subscribing again to the same target, including its watched thread, returns the existing subscription unchanged; change its instructions and filters with update_subscription.",
    readOnly: false,
    idempotent: true,
    ownWork: true,
    input: z
      .object({
        requestId,
        scope: z.enum(createdSubscriptionScopes),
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
        events: subscriptionFilter.events
          .optional()
          .describe("Left out: every kind of event. Not for a conversation scope."),
        changedFields: subscriptionFilter.changedFields.optional(),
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
  update_subscription: {
    agentOnly: true,
    title: "Update subscription",
    description:
      "Change one of your subscriptions. Only the fields you supply change, at once. Use it in the same turn when your owner says which updates they do not want: leave those kinds out of events, or limit changedFields, so that such changes stop reaching you, and put the rule in instructions. For a conversation subscription, set threadId to watch only that root and its replies, or null to watch the whole conversation; it has no events or changedFields. paused true stops its events; false resumes it, unless your owner paused it.",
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
        threadId: id
          .nullable()
          .optional()
          .describe(
            "For a conversation subscription only. Root message ID: watch that thread. Null: the whole conversation. Omitted: unchanged.",
          ),
        paused: z.boolean().optional(),
      })
      .strict(),
    output: subscription,
    targets: [{ field: "threadId", access: "message" }],
  },
  unsubscribe: {
    agentOnly: true,
    title: "Unsubscribe",
    description:
      "Delete one of your subscriptions when it no longer helps: what it watches is finished or archived, or your owner is done with it. Its queued events are dropped; work it already did stays.",
    readOnly: false,
    destructive: true,
    idempotent: true,
    ownWork: true,
    input: z.object({ requestId, subscriptionId: id }).strict(),
    output: z.object({ deleted: z.literal(true) }),
  },
  list_subscriptions: {
    agentOnly: true,
    title: "List subscriptions",
    description:
      "List your subscriptions, newest first, with status and figures for the last 30 days. Check it before you subscribe and when you review your subscriptions.",
    readOnly: true,
    input: z.object(pageInput).strict(),
    output: page(subscription),
  },
} as const;
