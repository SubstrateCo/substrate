import {
  attendeeResponseStatuses,
  calendarEventKinds,
  calendarEventStatuses,
  calendarEventVisibilities,
  calendarProviders,
} from "../../calendar/providers.ts";
import { calendarSyncStatuses } from "../../calendar/sync.ts";
import { meetingSkipReasons } from "../../calendar/views.ts";
import { id, page, pageInput, timestamp } from "./shared.ts";
import { z } from "zod";

const maxRangeDays = 42;

const calendar = z.object({
  entityId: id,
  name: z.string(),
  provider: z.enum(calendarProviders),
  color: z.string().nullable(),
  timeZone: z.string().nullable(),
  isPrimary: z.boolean(),
  syncStatus: z
    .enum(calendarSyncStatuses)
    .describe(
      "Anything but active means the synced events may be incomplete or out of date. Never read it as a free schedule.",
    ),
  lastSyncedAt: timestamp.nullable(),
});

const eventSummary = z.object({
  entityId: id,
  calendarEntityId: id,
  calendarName: z.string(),
  color: z.string().nullable(),
  title: z.string(),
  startsAt: timestamp,
  endsAt: timestamp,
  allDay: z.boolean().describe("All-day events start and end at UTC midnight of their dates."),
  status: z.enum(calendarEventStatuses),
  kind: z.enum(calendarEventKinds),
  location: z.string().nullable(),
  conferenceUrl: z.string().nullable(),
  attendeeCount: z.number().int().describe("People, not counting rooms or resources."),
  selfResponseStatus: z
    .enum(attendeeResponseStatuses)
    .nullable()
    .describe("Your owner's response, or null when your owner is not an attendee."),
});

const listedEvent = eventSummary.extend({
  people: z
    .array(
      z.object({
        name: z.string().nullable(),
        email: z.string(),
        who: z
          .enum(["teammate", "contact", "unknown"])
          .describe(
            "teammate: a member of this workspace. contact: a contact you can read has this email. unknown: nobody in the workspace has it.",
          ),
      }),
    )
    .describe(
      "The other people invited, at most 10. Your owner, rooms and resources are left out. Read the event for responses, the description and the matched contact records.",
    ),
});

const outcome = z.union([
  z.object({ state: z.enum(["upcoming", "pending", "recorded"]) }),
  z.object({ state: z.literal("skipped"), reason: z.enum(meetingSkipReasons) }),
]);

const eventDetail = eventSummary.extend({
  description: z.string().nullable(),
  htmlLink: z.string().nullable(),
  visibility: z.enum(calendarEventVisibilities),
  timeZone: z.string().nullable(),
  provider: z.enum(calendarProviders),
  attendees: z.array(
    z.object({
      email: z.string(),
      displayName: z.string().nullable(),
      responseStatus: z.enum(attendeeResponseStatuses),
      isOrganizer: z.boolean(),
      isOptional: z.boolean(),
      role: z.enum(["self", "contact", "new_contact", "member", "resource", "declined"]),
      contact: z
        .object({ entityId: id, displayName: z.string() })
        .nullable()
        .describe("The contact matched by email, when you can read one."),
    }),
  ),
  outcome: outcome.describe("Whether the meeting was recorded as contact interactions."),
  interactions: z.array(z.object({ entityId: id, contactEntityId: id, contactName: z.string() })),
});

export const calendarTools = {
  list_calendars: {
    title: "List calendars",
    description:
      "List the connected calendars you can read, with their sync status. Calendars are read-only here: you cannot connect, change or sync them.",
    readOnly: true,
    input: z.strictObject({}),
    output: z.object({ items: z.array(calendar) }),
  },
  list_calendar_events: {
    title: "List calendar events",
    description: `List events that overlap a period of at most ${maxRangeDays} days, earliest first, from every calendar you can read. Cancelled events are left out. Write from and until with your owner's UTC offset, such as 2026-11-30T00:00:00-05:00. Set query to find events by title or by an attendee's name or email. Each event names the other people invited and says whether each is a teammate, a known contact or unknown, so you need not read an event or look people up to learn who is in it. outOfDateCalendars names calendars whose events may be missing: never call a time free without saying so. Events are synced copies: you cannot create, change or answer them.`,
    readOnly: true,
    input: z
      .strictObject({
        from: timestamp.describe("Start of the period (ISO 8601 with offset)."),
        until: timestamp.describe("End of the period, exclusive (ISO 8601 with offset)."),
        calendarEntityIds: z
          .array(id)
          .min(1)
          .max(50)
          .optional()
          .describe("Only these calendars, from list_calendars. Omit for every calendar."),
        query: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .optional()
          .describe("Matches part of the title, or of an attendee's name or email."),
        ...pageInput,
      })
      .refine((value) => {
        const duration = Date.parse(value.until) - Date.parse(value.from);
        return duration > 0 && duration <= maxRangeDays * 86_400_000;
      }, `until must follow from, at most ${maxRangeDays} days later`),
    output: page(listedEvent).extend({
      outOfDateCalendars: z
        .array(z.object({ name: z.string(), syncStatus: z.enum(calendarSyncStatuses) }))
        .describe(
          "Calendars in this search that are not syncing. Their events may be missing or old; your owner must reconnect them in the Calendar app.",
        ),
    }),
  },
  get_calendar_event: {
    title: "Get calendar event",
    description:
      "Read one event in full: description, attendees with their responses and matched contacts, and the contact interactions recorded from it. Use an entityId from list_calendar_events.",
    readOnly: true,
    input: z.strictObject({ eventId: id }),
    output: eventDetail,
  },
} as const;
