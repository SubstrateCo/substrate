import { numberFilterOperators } from "../filters.ts";
import { utcTimestamp } from "../timestamps.ts";
import { workspaceInput } from "../workspace.ts";
import { z } from "zod";

/** A query string sends one ID as a string and several as an array. */
const calendarEntityIds = z
  .union([z.uuid(), z.array(z.uuid()).max(50)])
  .transform((value) => (Array.isArray(value) ? value : [value]))
  .optional();
/** What happened. The database enum and every kind list derive from this one. */
export const interactionKinds = ["email", "meeting", "call", "message", "note", "other"] as const;
/** How the interaction was recorded. The database enum and every origin list derive from this. */
export const interactionOrigins = ["manual", "message_publication", "calendar_event"] as const;
export const interactionDayRanges = ["7", "30", "all"] as const;
/** How a contact took part: a meeting's organizer, or anyone else. */
export const interactionParticipantRoles = ["participant", "organizer"] as const;
export type InteractionKind = (typeof interactionKinds)[number];
export type InteractionOrigin = (typeof interactionOrigins)[number];
export type InteractionParticipantRole = (typeof interactionParticipantRoles)[number];

/** The contacts an interaction was with. A repeated contact counts once. */
export const interactionParticipants = z
  .array(z.uuid())
  .min(1)
  .max(50)
  .transform((ids) => [...new Set(ids)]);

export const interactionRecord = workspaceInput.extend({ entityId: z.uuid() });
export const contactInteractionList = workspaceInput.extend({ contactEntityId: z.uuid() });
export const interactionFields = z.object({
  participants: interactionParticipants,
  kind: z.enum(interactionKinds),
  occurredAt: utcTimestamp,
  endedAt: utcTimestamp.nullable().optional(),
  summary: z.string().trim().min(1).max(10000),
});
export const interactionWrite = z.discriminatedUnion("action", [
  workspaceInput.extend({ action: z.literal("createInteraction"), ...interactionFields.shape }),
  workspaceInput.extend({
    action: z.literal("publishInteraction"),
    ...interactionFields.shape,
    messageId: z.uuid(),
    consentToContactAudience: z.literal(true),
  }),
  /**
   * Changes only the supplied fields. Participants, kind and times change only on manual
   * interactions. `participants` replaces the whole list.
   */
  interactionRecord.extend({
    action: z.literal("updateInteraction"),
    participants: interactionParticipants.optional(),
    summary: interactionFields.shape.summary.optional(),
    kind: interactionFields.shape.kind.optional(),
    occurredAt: utcTimestamp.optional(),
    endedAt: utcTimestamp.nullable().optional(),
  }),
  interactionRecord.extend({ action: z.literal("deleteInteraction") }),
]);
export type InteractionWrite = z.output<typeof interactionWrite>;

export const interactionPeriod = workspaceInput
  .extend({
    from: utcTimestamp,
    until: utcTimestamp,
    timeZone: z
      .string()
      .max(100)
      .refine((zone) => {
        try {
          new Intl.DateTimeFormat("en", { timeZone: zone });
          return true;
        } catch {
          return false;
        }
      }),
    /** Only interactions the signed-in actor logged. The server derives the actor. */
    loggedBy: z.literal("me").optional(),
    /** Only interactions recorded from any of these calendars. */
    sourceCalendarEntityIds: calendarEntityIds,
    /** Leave out interactions recorded from these calendars. Other interactions stay. */
    excludedSourceCalendarEntityIds: calendarEntityIds,
  })
  .refine(({ from, until }) => {
    const duration = Date.parse(until) - Date.parse(from);
    return duration > 0 && duration <= 32 * 86_400_000;
  }, "Choose a period of at most 32 days.");
export const interactionTimeline = interactionPeriod
  .safeExtend({
    contactEntityId: z.uuid().optional(),
    companyEntityId: z.uuid().optional(),
    scope: z.enum(["related", "linked"]).optional(),
    allTime: z.literal("true").optional(),
    kind: interactionFields.shape.kind.optional(),
    origin: z.enum(interactionOrigins).optional(),
    search: z.string().trim().max(200).optional(),
    beforeOccurredAt: utcTimestamp.optional(),
    beforeEntityId: z.uuid().optional(),
  })
  .refine(
    (input) => !!input.beforeOccurredAt === !!input.beforeEntityId,
    "Both cursor fields are required.",
  );
export type InteractionPeriod = z.output<typeof interactionPeriod>;
export type InteractionCalendarFilter = Pick<
  InteractionPeriod,
  "sourceCalendarEntityIds" | "excludedSourceCalendarEntityIds"
>;
export type InteractionTimeline = z.output<typeof interactionTimeline>;
export type InteractionTimelineCursor = Pick<
  InteractionTimeline,
  "beforeOccurredAt" | "beforeEntityId"
>;
export const interactionProfile = interactionRecord.extend({ type: z.enum(["person", "company"]) });
export type InteractionProfileType = z.output<typeof interactionProfile>["type"];
export const interactionDirectory = interactionPeriod
  .safeExtend({
    type: z.enum(["people", "companies"]),
    search: z.string().trim().max(200).optional(),
    repeat: z.literal("true").optional(),
    countOperator: z.enum(numberFilterOperators).optional(),
    count: z.coerce.number().int().min(0).max(1_000_000).optional(),
    countUntil: z.coerce.number().int().min(0).max(1_000_000).optional(),
    allTime: z.literal("true").optional(),
    sort: z.enum(["latest", "name", "count"]).optional(),
    offset: z.coerce.number().int().min(0).max(1_000_000).optional(),
    pageSize: z.coerce.number().int().min(1).max(100).optional(),
  })
  .refine(
    (input) =>
      input.countOperator
        ? input.count !== undefined &&
          (input.countOperator === "between"
            ? input.countUntil !== undefined && input.countUntil >= input.count
            : input.countUntil === undefined)
        : input.count === undefined && input.countUntil === undefined,
    "Enter a valid interaction count or range.",
  );
export type InteractionDirectory = z.output<typeof interactionDirectory>;
export const interactionDirectoryQuery = (data: InteractionDirectory) => ({
  ...data,
  offset: data.offset?.toString(),
  pageSize: data.pageSize?.toString(),
  count: data.count?.toString(),
  countUntil: data.countUntil?.toString(),
});
