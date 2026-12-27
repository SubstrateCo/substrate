import {
  calendarEventStatuses,
  calendarEventVisibilities,
  syncFutureDays,
  type AttendeeResponseStatus,
  type CalendarEventKind,
  type ProviderCalendar,
  type ProviderCalendarAttendee,
  type ProviderCalendarEvent,
  type ProviderSyncResult,
} from "@substrate/contracts/calendar";

import {
  createGoogleClient,
  GoogleError,
  GoogleGone,
  googlePages,
  GoogleReauthRequired,
  GoogleScopeMissing,
  type GoogleClient,
  type GoogleFetch,
} from "../../integrations/google";
import {
  CalendarAccessRequired,
  CalendarCursorExpired,
  CalendarProviderFailure,
  ProviderNotConfigured,
  type CalendarProviderError,
} from "./errors";
import type { CalendarAccountRef, CalendarProviderAdapter } from "./providers";
import { Effect, Stream } from "effect";
import { z } from "zod";

const api = "https://www.googleapis.com/calendar/v3";

const kinds = {
  default: "default",
  focusTime: "focus_time",
  outOfOffice: "out_of_office",
  workingLocation: "working_location",
  birthday: "birthday",
  fromGmail: "from_gmail",
  other: "other",
} as const satisfies Record<string, CalendarEventKind>;
const responses = {
  needsAction: "needs_action",
  accepted: "accepted",
  declined: "declined",
  tentative: "tentative",
} as const satisfies Record<string, AttendeeResponseStatus>;
const googleKinds = [
  "default",
  "focusTime",
  "outOfOffice",
  "workingLocation",
  "birthday",
  "fromGmail",
  "other",
] as const;
const googleResponses = ["needsAction", "accepted", "declined", "tentative"] as const;

const person = z.object({
  email: z.string().optional(),
  displayName: z.string().optional(),
  self: z.boolean().optional(),
});
const attendee = person.extend({
  organizer: z.boolean().optional(),
  optional: z.boolean().optional(),
  resource: z.boolean().optional(),
  responseStatus: z.enum(googleResponses).catch("needsAction"),
});
const eventTime = z.object({
  date: z.string().optional(),
  dateTime: z.string().optional(),
  timeZone: z.string().optional(),
});
export const googleEvent = z.object({
  id: z.string().min(1),
  status: z.enum(calendarEventStatuses).catch("confirmed"),
  iCalUID: z.string().optional(),
  recurringEventId: z.string().optional(),
  eventType: z.enum(googleKinds).optional().catch("other"),
  summary: z.string().optional(),
  description: z.string().optional(),
  location: z.string().optional(),
  htmlLink: z.string().optional(),
  hangoutLink: z.string().optional(),
  conferenceData: z
    .object({
      entryPoints: z
        .array(z.object({ entryPointType: z.string().optional(), uri: z.string().optional() }))
        .optional(),
    })
    .optional(),
  visibility: z.enum(calendarEventVisibilities).catch("default"),
  start: eventTime.optional(),
  end: eventTime.optional(),
  updated: z.string().optional(),
  organizer: person.optional(),
  attendees: z.array(attendee).optional(),
});
type GoogleEvent = z.output<typeof googleEvent>;

const eventPage = z.object({
  items: z.array(googleEvent).default([]),
  nextPageToken: z.string().optional(),
  nextSyncToken: z.string().optional(),
});
const calendarListPage = z.object({
  items: z
    .array(
      z.object({
        id: z.string(),
        summary: z.string().optional(),
        summaryOverride: z.string().optional(),
        backgroundColor: z.string().optional(),
        timeZone: z.string().optional(),
        primary: z.boolean().optional(),
      }),
    )
    .default([]),
  nextPageToken: z.string().optional(),
});
const dateOnly = z.iso.date();
function instant(time: z.output<typeof eventTime> | undefined) {
  if (time?.date !== undefined)
    return dateOnly.safeParse(time.date).success
      ? { at: `${time.date}T00:00:00.000Z`, allDay: true }
      : undefined;
  const parsed = time?.dateTime ? new Date(time.dateTime) : undefined;
  if (!parsed || Number.isNaN(parsed.getTime())) return undefined;
  return { at: parsed.toISOString(), allDay: false };
}

const normalizeEmail = (email: string) => email.trim().toLowerCase();
// Group and resource calendars organize events too; they are not people.
const isCalendarAddress = (email: string) => email.endsWith("calendar.google.com");

function attendees(event: GoogleEvent): ProviderCalendarAttendee[] {
  const listed = (event.attendees ?? []).flatMap((entry): ProviderCalendarAttendee[] =>
    entry.email
      ? [
          {
            email: normalizeEmail(entry.email),
            displayName: entry.displayName ?? null,
            responseStatus: responses[entry.responseStatus],
            isOrganizer: entry.organizer ?? false,
            isSelf: entry.self ?? false,
            isOptional: entry.optional ?? false,
            isResource: entry.resource ?? false,
          },
        ]
      : [],
  );
  // Google omits the attendee list when the organizer invited only the owner.
  const organizer = event.organizer;
  const organizerEmail = organizer?.email ? normalizeEmail(organizer.email) : undefined;
  const organizerIsPerson =
    organizerEmail !== undefined && !organizer?.self && !isCalendarAddress(organizerEmail);
  const organizerListed = listed.some((entry) => entry.email === organizerEmail);
  if (organizerIsPerson && !organizerListed)
    listed.push({
      email: organizerEmail,
      displayName: organizer?.displayName ?? null,
      responseStatus: "accepted",
      isOrganizer: true,
      isSelf: false,
      isOptional: false,
      isResource: false,
    });
  return listed;
}

export function normalizeGoogleEvent(event: GoogleEvent): ProviderCalendarEvent | undefined {
  const start = instant(event.start);
  if (!start) return undefined;
  if (event.end?.date !== undefined && !dateOnly.safeParse(event.end.date).success)
    return undefined;
  const end = instant(event.end) ?? start;
  const video = event.conferenceData?.entryPoints?.find(
    (entry) => entry.entryPointType === "video" && entry.uri,
  );
  return {
    providerEventId: event.id,
    icalUid: event.iCalUID ?? null,
    recurringEventId: event.recurringEventId ?? null,
    kind: kinds[event.eventType ?? "default"],
    status: event.status,
    title: event.summary ?? "",
    description: event.description ?? null,
    location: event.location ?? null,
    conferenceUrl: event.hangoutLink ?? video?.uri ?? null,
    htmlLink: event.htmlLink ?? null,
    visibility: event.visibility,
    startsAt: start.at,
    endsAt: end.at,
    allDay: start.allDay,
    timeZone: event.start?.timeZone ?? null,
    providerUpdatedAt: event.updated ?? null,
    attendees: attendees(event),
  };
}

export function calendarError(error: GoogleError) {
  const { errorCode, message } = error;
  if (error instanceof GoogleReauthRequired || error instanceof GoogleScopeMissing)
    return new CalendarAccessRequired(errorCode, message, { cause: error });
  if (error instanceof GoogleGone)
    return new CalendarCursorExpired(errorCode, message, { cause: error });
  if (errorCode === "provider_not_configured") return new ProviderNotConfigured({ cause: error });
  return new CalendarProviderFailure(errorCode, message, { cause: error });
}

function mapped<T>(call: Effect.Effect<T, GoogleError | CalendarProviderError | z.ZodError>) {
  return call.pipe(
    Effect.mapError((error) => {
      if (error instanceof GoogleError) return calendarError(error);
      if (error instanceof z.ZodError)
        return new CalendarProviderFailure(
          "provider_invalid_response",
          "Google returned an invalid response.",
          { cause: error },
        );
      return error;
    }),
  );
}

export function createGoogleCalendar(deps: {
  accessToken: (account: CalendarAccountRef) => Promise<string>;
  refreshToken: (account: CalendarAccountRef) => Promise<string>;
  fetch?: GoogleFetch;
}): CalendarProviderAdapter {
  const client = Effect.fn("GoogleCalendar.client")(function* (
    account: CalendarAccountRef,
  ): Effect.fn.Return<GoogleClient, GoogleError> {
    const token = yield* Effect.tryPromise({
      try: () => deps.accessToken(account),
      catch: (error) => {
        if (error instanceof GoogleError) return error;
        throw error;
      },
    });
    return createGoogleClient({
      token,
      product: "calendar",
      refreshToken: () => deps.refreshToken(account),
      fetch: deps.fetch,
    });
  });
  const url = (path: string, query: URLSearchParams) => `${api}${path}?${query}`;

  return {
    listCalendars: Effect.fn("GoogleCalendar.listCalendars")(function* (
      account: CalendarAccountRef,
    ) {
      const google = yield* client(account);
      const calendars: ProviderCalendar[] = [];
      const pages = googlePages((pageToken) => {
        const query = new URLSearchParams({ maxResults: "250" });
        if (pageToken) query.set("pageToken", pageToken);
        return google.get(url("/users/me/calendarList", query), calendarListPage);
      });
      yield* Stream.runForEach(pages, (page) =>
        Effect.sync(() => {
          for (const item of page.items)
            calendars.push({
              providerCalendarId: item.id,
              name: item.summaryOverride ?? item.summary ?? "",
              color: item.backgroundColor ?? null,
              timeZone: item.timeZone ?? null,
              isPrimary: item.primary ?? false,
            });
        }),
      );
      return calendars;
    }, mapped),

    syncEvents: Effect.fn("GoogleCalendar.syncEvents")(function* (
      account: CalendarAccountRef,
      {
        providerCalendarId,
        syncCursor,
        syncWindowStart,
        now,
      }: Parameters<CalendarProviderAdapter["syncEvents"]>[1],
    ) {
      const google = yield* client(account);
      const fullSync = syncCursor === null;
      const result: ProviderSyncResult = {
        fullSync,
        events: [],
        cancelledEventIds: [],
        nextCursor: null,
      };
      const path = `/calendars/${encodeURIComponent(providerCalendarId)}/events`;
      const pages = googlePages((pageToken) => {
        // Incremental syncs repeat the full sync's parameters except the window. Google always
        // returns deleted events with a sync token.
        const query = new URLSearchParams({ singleEvents: "true", maxResults: "2500" });
        if (syncCursor === null) {
          query.set("showDeleted", "false");
          query.set("timeMin", syncWindowStart.toISOString());
          query.set("timeMax", new Date(now.getTime() + syncFutureDays * 86_400_000).toISOString());
        } else {
          query.set("showDeleted", "true");
          query.set("syncToken", syncCursor);
        }
        if (pageToken) query.set("pageToken", pageToken);
        return google.get(url(path, query), eventPage);
      });
      yield* Stream.runForEach(pages, (page) =>
        Effect.gen(function* () {
          for (const item of page.items) {
            if (item.status === "cancelled") {
              if (!fullSync) result.cancelledEventIds.push(item.id);
              continue;
            }
            const event = normalizeGoogleEvent(item);
            if (!event)
              return yield* Effect.fail(
                new CalendarProviderFailure(
                  "provider_invalid_response",
                  "Google returned an event without a usable start time.",
                ),
              );
            result.events.push(event);
          }
          result.nextCursor = page.nextPageToken ? null : (page.nextSyncToken ?? null);
        }),
      );
      if (!result.nextCursor)
        return yield* Effect.fail(
          new CalendarProviderFailure("provider_no_cursor", "Google gave no sync cursor."),
        );
      return result;
    }, mapped),
  };
}
