import {
  GoogleGone,
  GoogleNotFound,
  GoogleRateLimited,
  GoogleReauthRequired,
  GoogleScopeMissing,
  GoogleUnavailable,
} from "../../integrations/google";
import {
  CalendarAccessRequired,
  CalendarCursorExpired,
  CalendarProviderError,
  CalendarProviderFailure,
  ProviderNotConfigured,
} from "./errors";
import {
  calendarError,
  createGoogleCalendar,
  dateOnly,
  googleEvent,
  normalizeGoogleEvent,
} from "./google";
import { describe, expect, spyOn, test } from "bun:test";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
const normalize = (event: Json) => normalizeGoogleEvent(googleEvent.parse(event));

describe("Google event normalization", () => {
  test("validates each all-day boundary once and keeps the exclusive end", () => {
    const checks = spyOn(dateOnly, "safeParse");
    try {
      expect(
        normalize({
          id: "all-day",
          start: { date: "2026-11-23" },
          end: { date: "2026-11-25" },
        }),
      ).toMatchObject({
        startsAt: "2026-11-23T00:00:00.000Z",
        endsAt: "2026-11-25T00:00:00.000Z",
        allDay: true,
      });
      expect(checks).toHaveBeenCalledTimes(2);
    } finally {
      checks.mockRestore();
    }
  });

  test("impossible date-only starts and ends cannot become provider timestamps", () => {
    for (const date of [
      "2026-02-31",
      "2026-02-29",
      "1900-02-29",
      "2026-04-31",
      "2026-00-12",
      "2026-13-01",
      "2026-01-00",
      "not a date",
    ]) {
      expect(normalize({ id: "invalid-start", start: { date } })).toBeUndefined();
      expect(
        normalize({
          id: "invalid-end",
          start: { date: "2026-01-01" },
          end: { date },
        }),
      ).toBeUndefined();
    }
  });

  test("valid leap-day all-day events retain UTC date boundaries", () => {
    for (const date of ["2024-02-29", "2000-02-29", "0096-02-29"]) {
      expect(normalize({ id: "leap-day", start: { date } })).toMatchObject({
        startsAt: `${date}T00:00:00.000Z`,
        endsAt: `${date}T00:00:00.000Z`,
        allDay: true,
      });
    }
  });

  test("a timed meeting keeps its people, roles, responses and video link", () => {
    expect(
      normalize({
        id: "event-1",
        status: "confirmed",
        iCalUID: "ical-1@google.com",
        eventType: "default",
        summary: "Pipeline review",
        description: "Agenda",
        location: "Room 4",
        htmlLink: "https://calendar.google.com/event?eid=1",
        visibility: "private",
        start: { dateTime: "2026-11-23T10:00:00-05:00", timeZone: "America/Toronto" },
        end: { dateTime: "2026-11-23T10:30:00-05:00", timeZone: "America/Toronto" },
        updated: "2026-11-20T12:00:00.000Z",
        conferenceData: {
          entryPoints: [
            { entryPointType: "phone", uri: "tel:+1-555-0100" },
            { entryPointType: "video", uri: "https://meet.example.test/abc" },
          ],
        },
        organizer: { email: "Lead@Partner.example", displayName: "Lead" },
        attendees: [
          { email: "me@example.test", self: true, responseStatus: "accepted" },
          {
            email: "Lead@Partner.example",
            displayName: "Lead",
            organizer: true,
            responseStatus: "needsAction",
          },
          { email: "optional@partner.example", optional: true, responseStatus: "tentative" },
          {
            email: "room@resource.calendar.google.com",
            resource: true,
            responseStatus: "accepted",
          },
          { displayName: "No email" },
        ],
      }),
    ).toEqual({
      providerEventId: "event-1",
      icalUid: "ical-1@google.com",
      recurringEventId: null,
      kind: "default",
      status: "confirmed",
      title: "Pipeline review",
      description: "Agenda",
      location: "Room 4",
      conferenceUrl: "https://meet.example.test/abc",
      htmlLink: "https://calendar.google.com/event?eid=1",
      visibility: "private",
      startsAt: "2026-11-23T15:00:00.000Z",
      endsAt: "2026-11-23T15:30:00.000Z",
      allDay: false,
      timeZone: "America/Toronto",
      providerUpdatedAt: "2026-11-20T12:00:00.000Z",
      attendees: [
        {
          email: "me@example.test",
          displayName: null,
          responseStatus: "accepted",
          isOrganizer: false,
          isSelf: true,
          isOptional: false,
          isResource: false,
        },
        {
          email: "lead@partner.example",
          displayName: "Lead",
          responseStatus: "needs_action",
          isOrganizer: true,
          isSelf: false,
          isOptional: false,
          isResource: false,
        },
        {
          email: "optional@partner.example",
          displayName: null,
          responseStatus: "tentative",
          isOrganizer: false,
          isSelf: false,
          isOptional: true,
          isResource: false,
        },
        {
          email: "room@resource.calendar.google.com",
          displayName: null,
          responseStatus: "accepted",
          isOrganizer: false,
          isSelf: false,
          isOptional: false,
          isResource: true,
        },
      ],
    });
  });

  test("an all-day event without a title starts and ends at UTC midnight", () => {
    expect(
      normalize({
        id: "holiday",
        start: { date: "2026-12-24" },
        end: { date: "2026-12-26" },
      }),
    ).toMatchObject({
      title: "",
      allDay: true,
      startsAt: "2026-12-24T00:00:00.000Z",
      endsAt: "2026-12-26T00:00:00.000Z",
      timeZone: null,
      kind: "default",
      status: "confirmed",
      visibility: "default",
      attendees: [],
    });
  });

  test("Google event types map to contract kinds, and unknown types are other", () => {
    const types = [
      "default",
      "focusTime",
      "outOfOffice",
      "workingLocation",
      "birthday",
      "fromGmail",
      "newType",
    ];
    const items = types.map((eventType) => ({
      id: eventType,
      eventType,
      start: { date: "2026-12-01" },
      end: { date: "2026-12-02" },
    }));
    const kinds = Object.fromEntries(
      items.map((item) => {
        const entry = normalize(item)!;
        return [entry.providerEventId, entry.kind];
      }),
    );
    expect(kinds).toEqual({
      default: "default",
      focusTime: "focus_time",
      outOfOffice: "out_of_office",
      workingLocation: "working_location",
      birthday: "birthday",
      fromGmail: "from_gmail",
      newType: "other",
    });
  });

  test("a recurring occurrence keeps its own ID and the series ID, and prefers the Meet link", () => {
    expect(
      normalize({
        id: "series_20261123T150000Z",
        recurringEventId: "series",
        hangoutLink: "https://meet.google.com/aaa-bbbb-ccc",
        conferenceData: { entryPoints: [{ entryPointType: "video", uri: "https://other.test" }] },
        start: { dateTime: "2026-11-23T15:00:00Z" },
        end: { dateTime: "2026-11-23T15:30:00Z" },
      }),
    ).toMatchObject({
      providerEventId: "series_20261123T150000Z",
      recurringEventId: "series",
      conferenceUrl: "https://meet.google.com/aaa-bbbb-ccc",
    });
  });

  test("an organizer that Google leaves out of the attendees is added, except the owner or a group calendar", () => {
    const times = {
      start: { dateTime: "2026-11-23T15:00:00Z" },
      end: { dateTime: "2026-11-23T16:00:00Z" },
    };
    expect(
      normalize({ id: "1", ...times, organizer: { email: "host@partner.example" } })?.attendees,
    ).toEqual([
      {
        email: "host@partner.example",
        displayName: null,
        responseStatus: "accepted",
        isOrganizer: true,
        isSelf: false,
        isOptional: false,
        isResource: false,
      },
    ]);
    expect(
      normalize({ id: "2", ...times, organizer: { email: "me@example.test", self: true } })
        ?.attendees,
    ).toEqual([]);
    expect(
      normalize({ id: "3", ...times, organizer: { email: "team@group.calendar.google.com" } })
        ?.attendees,
    ).toEqual([]);
  });

  test("an event without usable times is skipped", () => {
    expect(normalize({ id: "broken", start: { dateTime: "not a date" } })).toBeUndefined();
  });
});

type Page = { status?: number; body: Json };
const account = { userId: "user-1", accountId: "account-row-1" };
function provider(pages: Page[], tokenFailure?: Error) {
  const urls: URL[] = [];
  const tokens: unknown[] = [];
  const authorization: (string | null)[] = [];
  const adapter = createGoogleCalendar({
    accessToken: async (input) => {
      tokens.push(input);
      if (tokenFailure) throw tokenFailure;
      return "token";
    },
    refreshToken: async () => {
      throw new GoogleReauthRequired();
    },
    fetch: async (url, init) => {
      urls.push(new URL(url));
      authorization.push(new Headers(init.headers).get("authorization"));
      const page = pages.shift();
      if (!page) throw new Error("No more fixture pages.");
      return Response.json(page.body, { status: page.status ?? 200 });
    },
  });
  return { adapter, urls, tokens, authorization };
}
const window = {
  providerCalendarId: "team@example.test",
  syncWindowStart: new Date("2026-10-24T00:00:00Z"),
  now: new Date("2026-11-23T00:00:00Z"),
};
const event = (id: string, status = "confirmed") => ({
  id,
  status,
  start: { dateTime: "2026-11-23T15:00:00Z" },
  end: { dateTime: "2026-11-23T16:00:00Z" },
});
async function providerError<A, E>(call: Effect.Effect<A, E>) {
  try {
    await Effect.runPromise(call);
  } catch (error) {
    if (error instanceof CalendarProviderError)
      return { type: error.constructor, errorCode: error.errorCode };
    throw error;
  }
  throw new Error("Expected the call to fail.");
}
const syncError = (pages: Page[], syncCursor: string | null = "cursor") =>
  providerError(provider(pages).adapter.syncEvents(account, { ...window, syncCursor }));

describe("Google Calendar failures", () => {
  const malformed: Json[] = [
    { status: "cancelled" },
    { id: "broken", start: { dateTime: "invalid" } },
  ];
  test.each(malformed)("malformed change %j cannot commit the next sync token", async (item) => {
    expect(
      await syncError([{ body: { items: [event("valid"), item], nextSyncToken: "next" } }]),
    ).toMatchObject({ errorCode: "provider_invalid_response" });
  });
  test("a malformed provider page is a provider failure, not caller validation", async () => {
    const { adapter } = provider([{ body: { items: "not an array" } }]);
    expect(await providerError(adapter.listCalendars(account))).toEqual({
      type: CalendarProviderFailure,
      errorCode: "provider_invalid_response",
    });
  });

  test("unexpected credential errors remain defects and never reach the provider", async () => {
    const cause = new TypeError("Unexpected credential implementation error.");
    const { adapter, urls } = provider([], cause);
    const failure = await Effect.runPromise(Effect.result(adapter.listCalendars(account))).catch(
      (error) => error,
    );
    expect(failure).toBe(cause);
    expect(urls).toEqual([]);
  });

  test("a calendar sync recovers a rejected token for its own account without losing the cursor", async () => {
    const recovered: (typeof account)[] = [];
    const authorization: (string | null)[] = [];
    const adapter = createGoogleCalendar({
      accessToken: async () => "expired",
      refreshToken: async (input) => {
        recovered.push(input);
        return "fresh";
      },
      fetch: async (_url, init) => {
        authorization.push(new Headers(init.headers).get("authorization"));
        return authorization.length === 1
          ? Response.json({}, { status: 401 })
          : Response.json({ items: [event("meeting")], nextSyncToken: "next-cursor" });
      },
    });
    const synced = await Effect.runPromise(
      adapter.syncEvents(account, { ...window, syncCursor: "cursor" }),
    );
    expect(synced.nextCursor).toBe("next-cursor");
    expect(synced.events.map((event) => event.providerEventId)).toEqual(["meeting"]);
    expect(recovered).toEqual([account]);
    expect(authorization).toEqual(["Bearer expired", "Bearer fresh"]);
  });

  test("an expired sync token resets, and a grant without calendar access names the calendar", async () => {
    expect(await syncError([{ status: 410, body: { error: { code: 410 } } }])).toEqual({
      type: CalendarCursorExpired,
      errorCode: "provider_gone",
    });
    expect(
      await syncError([
        {
          status: 403,
          body: { error: { details: [{ reason: "ACCESS_TOKEN_SCOPE_INSUFFICIENT" }] } },
        },
      ]),
    ).toEqual({ type: CalendarAccessRequired, errorCode: "calendar_scope_missing" });
    expect(await syncError([{ status: 401, body: {} }])).toEqual({
      type: CalendarAccessRequired,
      errorCode: "reauth_required",
    });
  });

  test("a failed token load leaves the adapter as a calendar error", async () => {
    const revoked = provider([], new GoogleReauthRequired());
    expect(await providerError(revoked.adapter.listCalendars(account))).toEqual({
      type: CalendarAccessRequired,
      errorCode: "reauth_required",
    });
    const unconfigured = provider(
      [],
      new GoogleUnavailable("provider_not_configured", "Google is not configured."),
    );
    expect(
      await providerError(
        unconfigured.adapter.syncEvents(account, { ...window, syncCursor: null }),
      ),
    ).toEqual({ type: ProviderNotConfigured, errorCode: "provider_not_configured" });
  });

  test("Google errors map to calendar errors with the same code and the Google error as cause", () => {
    const cases = [
      [new GoogleReauthRequired(), CalendarAccessRequired],
      [new GoogleScopeMissing("calendar"), CalendarAccessRequired],
      [new GoogleGone(), CalendarCursorExpired],
      [new GoogleUnavailable("provider_not_configured", "Not configured."), ProviderNotConfigured],
      [new GoogleRateLimited(1000), CalendarProviderFailure],
      [new GoogleNotFound(), CalendarProviderFailure],
      [new GoogleUnavailable("provider_http_503", "Down", 503), CalendarProviderFailure],
      [new GoogleUnavailable("credential_unavailable", "No tokens."), CalendarProviderFailure],
    ] as const;
    for (const [google, type] of cases) {
      const mapped = calendarError(google);
      expect(mapped).toBeInstanceOf(type);
      expect(mapped.errorCode).toBe(google.errorCode);
      expect(mapped.cause).toBe(google);
    }
  });

  test("a last page without a sync token fails instead of saving no cursor", async () => {
    expect(await syncError([{ body: { items: [event("a")] } }], null)).toMatchObject({
      errorCode: "provider_no_cursor",
    });
  });

  test("a sync token on an intermediate page cannot replace the final cursor", async () => {
    expect(
      await syncError([
        { body: { items: [event("a")], nextPageToken: "next", nextSyncToken: "not-final" } },
        { body: { items: [event("b")] } },
      ]),
    ).toMatchObject({ errorCode: "provider_no_cursor" });
  });

  test("a failure on a later page rejects the sync instead of returning partial events", async () => {
    expect(
      await syncError([
        { body: { items: [event("a")], nextPageToken: "next" } },
        { status: 410, body: {} },
      ]),
    ).toEqual({ type: CalendarCursorExpired, errorCode: "provider_gone" });
  });
});

describe("Google sync paging", () => {
  test("calendar listing follows all pages and preserves each calendar's metadata", async () => {
    const { adapter, urls } = provider([
      {
        body: {
          items: [{ id: "primary", summary: "Original", summaryOverride: "Work", primary: true }],
          nextPageToken: "next",
        },
      },
      { body: { items: [{ id: "team", backgroundColor: "#fff", timeZone: "UTC" }] } },
    ]);
    expect(await Effect.runPromise(adapter.listCalendars(account))).toEqual([
      { providerCalendarId: "primary", name: "Work", color: null, timeZone: null, isPrimary: true },
      { providerCalendarId: "team", name: "", color: "#fff", timeZone: "UTC", isPrimary: false },
    ]);
    expect(urls.map((url) => Object.fromEntries(url.searchParams))).toEqual([
      { maxResults: "250" },
      { maxResults: "250", pageToken: "next" },
    ]);
  });

  test("a full sync pages through the window and returns the final cursor", async () => {
    const { adapter, urls, tokens, authorization } = provider([
      { body: { items: [event("a")], nextPageToken: "page-2" } },
      { body: { items: [event("b"), event("gone", "cancelled")], nextSyncToken: "cursor-1" } },
    ]);
    const result = await Effect.runPromise(
      adapter.syncEvents(account, { ...window, syncCursor: null }),
    );
    expect(result).toMatchObject({ fullSync: true, cancelledEventIds: [], nextCursor: "cursor-1" });
    expect(result.events.map((entry) => entry.providerEventId)).toEqual(["a", "b"]);
    expect(tokens).toEqual([account]);
    expect(authorization).toEqual(["Bearer token", "Bearer token"]);
    expect(urls.map((url) => url.pathname)).toEqual([
      "/calendar/v3/calendars/team%40example.test/events",
      "/calendar/v3/calendars/team%40example.test/events",
    ]);
    expect(urls.map((url) => Object.fromEntries(url.searchParams))).toEqual([
      {
        singleEvents: "true",
        maxResults: "2500",
        showDeleted: "false",
        timeMin: "2026-10-24T00:00:00.000Z",
        timeMax: "2027-05-22T00:00:00.000Z",
      },
      {
        singleEvents: "true",
        maxResults: "2500",
        showDeleted: "false",
        timeMin: "2026-10-24T00:00:00.000Z",
        timeMax: "2027-05-22T00:00:00.000Z",
        pageToken: "page-2",
      },
    ]);
  });

  test("an incremental sync returns changed events and cancelled IDs", async () => {
    const { adapter, urls } = provider([
      {
        body: {
          items: [event("changed"), event("removed", "cancelled")],
          nextSyncToken: "cursor-2",
        },
      },
    ]);
    const result = await Effect.runPromise(
      adapter.syncEvents(account, { ...window, syncCursor: "cursor-1" }),
    );
    expect(result).toMatchObject({
      fullSync: false,
      cancelledEventIds: ["removed"],
      nextCursor: "cursor-2",
    });
    expect(result.events.map((entry) => entry.providerEventId)).toEqual(["changed"]);
    expect(urls.map((url) => Object.fromEntries(url.searchParams))).toEqual([
      { singleEvents: "true", maxResults: "2500", showDeleted: "true", syncToken: "cursor-1" },
    ]);
  });

  test("a sync that never finishes paging stops after 200 HTTP requests", async () => {
    const { adapter, urls } = provider(
      Array.from({ length: 201 }, () => ({ body: { items: [], nextPageToken: "again" } })),
    );
    expect(
      await providerError(adapter.syncEvents(account, { ...window, syncCursor: "cursor" })),
    ).toEqual({ type: CalendarProviderFailure, errorCode: "provider_paging" });
    expect(urls).toHaveLength(200);
  });

  test("interruption aborts a later page without returning partial events or a cursor", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        let requests = 0;
        let completed = false;
        let signal: AbortSignal | undefined;
        const adapter = createGoogleCalendar({
          accessToken: async () => "token",
          refreshToken: async () => "fresh",
          fetch: async (_url, init) => {
            requests++;
            if (requests === 1)
              return Response.json({ items: [event("first")], nextPageToken: "next" });
            signal = init.signal ?? undefined;
            return new Promise<Response>(() => {});
          },
        });
        const fiber = yield* adapter.syncEvents(account, { ...window, syncCursor: null }).pipe(
          Effect.result,
          Effect.tap(() =>
            Effect.sync(() => {
              completed = true;
            }),
          ),
          Effect.forkChild,
        );
        yield* TestClock.adjust(0);
        expect(requests).toBe(2);
        expect(signal?.aborted).toBe(false);
        yield* Fiber.interrupt(fiber);
        yield* TestClock.adjust(60_000);
        expect(signal?.aborted).toBe(true);
        expect(completed).toBe(false);
        expect(requests).toBe(2);
      }).pipe(Effect.provide(TestClock.layer())),
    );
  });
});
