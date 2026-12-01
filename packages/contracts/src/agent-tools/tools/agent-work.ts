import { routineFields } from "../../agent-work/routines.ts";
import { helperStatuses } from "../../agent-work/turns.ts";
import { id, requestId, timestamp } from "./shared.ts";
import { z } from "zod";

const place = z
  .object({ conversationId: id, threadId: id.nullable() })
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
  destination: z.object({ conversationId: id, threadId: id.nullable() }),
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

const helperStatus = z.enum(helperStatuses);

/**
 * Tools that manage the agent's own routines, helpers and wakes. They change only the agent's own
 * work, so they never wait for approval. Routine changes run only in interactive turns.
 */
export const agentWorkTools = {
  start_helper: {
    agentOnly: true,
    title: "Start helper",
    description:
      "Start a helper agent in its own folder for a separate, self-contained task. It cannot post messages. Its report comes back to you as a new item when it finishes. At most 2 helpers run at a time.",
    readOnly: false,
    idempotent: true,
    ownWork: true,
    input: z
      .object({
        requestId,
        task: z
          .string()
          .trim()
          .min(1)
          .max(8000)
          .describe("Everything the helper needs: the goal, the context and the expected report."),
      })
      .strict(),
    output: z.object({ helperId: id, status: helperStatus }),
  },
  list_helpers: {
    agentOnly: true,
    title: "List helpers",
    description: "List your helpers in this session, newest first, with their reports.",
    readOnly: true,
    input: z.object({}).strict(),
    output: z.object({
      items: z.array(
        z.object({
          helperId: id,
          task: z.string(),
          status: helperStatus,
          report: z.string().nullable(),
          createdAt: timestamp,
        }),
      ),
    }),
  },
  message_helper: {
    agentOnly: true,
    title: "Message helper",
    description:
      "Send more instructions to a running helper. The helper reads them in its next turn, after the turn it runs now.",
    readOnly: false,
    ownWork: true,
    input: z.object({ helperId: id, text: z.string().trim().min(1).max(8000) }).strict(),
    output: z.object({ delivered: z.literal("queued") }),
  },
  stop_helper: {
    agentOnly: true,
    title: "Stop helper",
    description: "Stop a running helper. Its report, if any, stays available in list_helpers.",
    readOnly: false,
    ownWork: true,
    input: z.object({ helperId: id }).strict(),
    output: z.object({ helperId: id, status: helperStatus }),
  },
  finish_helper: {
    agentOnly: true,
    title: "Finish helper",
    description:
      "Helpers only. Report your result to the agent that started you, then end your turn.",
    readOnly: false,
    idempotent: true,
    ownWork: true,
    input: z.object({ report: z.string().trim().min(1).max(20000) }).strict(),
    output: z.object({ saved: z.literal(true) }),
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
} as const;
