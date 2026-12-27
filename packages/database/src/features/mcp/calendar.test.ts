import { organizationApps } from "../../core/apps/schema";
import { AccessDeniedError, AppDisabledError, ValidationError } from "../../errors";
import { calendars, member, user } from "../../schema";
import { detail, mcpFixture } from "../../testing/agent-work/mcp";
import { dmTurn } from "../../testing/agent-work/turns";
import {
  connectCalendar,
  providerAttendee,
  providerEvent,
  syncCalendarEvents,
} from "../../testing/calendar";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const week = { from: "2026-01-01T00:00:00-05:00", until: "2026-01-08T00:00:00-05:00" };

async function setup() {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const alice = await connectCalendar(f.db, { userId: "alice", organizationId: f.orgA });
  const bob = await connectCalendar(f.db, {
    userId: "bob",
    organizationId: f.orgA,
    calendar: { providerCalendarId: "bob@example.com", name: "Bob private" },
  });
  return { fixture, turn, alice: alice.calendar, bob: bob.calendar };
}

test("the agent reads its owner's calendars and events, not another member's", async () => {
  const { fixture, turn, alice, bob } = await setup();
  await syncCalendarEvents(f.db, alice.entityId, [
    providerEvent({ providerEventId: "standup", title: "Standup" }),
    providerEvent({ providerEventId: "gone", title: "Gone", status: "cancelled" }),
    providerEvent({
      providerEventId: "later",
      title: "Next month",
      startsAt: "2026-02-10T10:00:00.000Z",
      endsAt: "2026-02-10T11:00:00.000Z",
    }),
  ]);
  await syncCalendarEvents(f.db, bob.entityId, [
    providerEvent({ providerEventId: "secret", title: "Interview" }),
  ]);

  const calendars = await fixture.call("list_calendars", {}, turn);
  expect(calendars.items.map((item) => item.entityId)).toEqual([alice.entityId]);
  expect(calendars.items[0]).not.toHaveProperty("credentialAccountId");

  const events = await fixture.call("list_calendar_events", week, turn);
  expect(events.items.map((item) => item.title)).toEqual(["Standup"]);
  expect(events.nextCursor).toBeNull();

  const standup = await fixture.call("get_records", { recordId: events.items[0]!.entityId }, turn);
  expect(standup).toMatchObject({
    type: "calendar_event",
    title: "Standup",
    detail: { calendarEntityId: alice.entityId },
  });
});

test("an event of another member is denied, as if it did not exist", async () => {
  const { fixture, turn, bob } = await setup();
  await syncCalendarEvents(f.db, bob.entityId, [
    providerEvent({ providerEventId: "secret", title: "Interview" }),
  ]);
  const bobs = await (
    await f.forSession("bob", f.orgA)
  ).calendar.events({ from: week.from, until: week.until });
  expect(bobs).toHaveLength(1);
  expect(
    await rejection(fixture.call("get_records", { recordId: bobs[0]!.entityId }, turn)),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(fixture.call("get_records", { recordId: crypto.randomUUID() }, turn)),
  ).toBeInstanceOf(AccessDeniedError);
});

test("query finds events by title, attendee name or attendee email", async () => {
  const { fixture, turn, alice } = await setup();
  await syncCalendarEvents(f.db, alice.entityId, [
    providerEvent({ providerEventId: "a", title: "Quarterly planning" }),
    providerEvent({
      providerEventId: "b",
      title: "Catch-up",
      attendees: [providerAttendee("d.smith@acme.test", { displayName: "Dana Smith" })],
    }),
    providerEvent({
      providerEventId: "c",
      title: "Intro",
      attendees: [providerAttendee("dana@other.test")],
    }),
    providerEvent({ providerEventId: "d", title: "Lunch" }),
  ]);
  const titles = async (query: string) =>
    (await fixture.call("list_calendar_events", { ...week, query }, turn)).items
      .map((item) => item.title)
      .sort();
  expect(await titles("PLANNING")).toEqual(["Quarterly planning"]);
  expect(await titles("dana")).toEqual(["Catch-up", "Intro"]);
  expect(await titles("acme.test")).toEqual(["Catch-up"]);
  expect(await titles("nobody")).toEqual([]);
});

test("pages return every event once in start order, also when starts are equal", async () => {
  const { fixture, turn, alice } = await setup();
  await syncCalendarEvents(
    f.db,
    alice.entityId,
    ["a", "b", "c", "d", "e"].map((providerEventId, index) =>
      providerEvent({
        providerEventId,
        title: providerEventId,
        startsAt: index < 3 ? "2026-01-02T15:00:00.000Z" : `2026-01-0${index}T15:00:00.000Z`,
        endsAt: index < 3 ? "2026-01-02T16:00:00.000Z" : `2026-01-0${index}T16:00:00.000Z`,
      }),
    ),
  );
  const all = await fixture.call("list_calendar_events", { ...week, limit: 100 }, turn);
  expect(all.items).toHaveLength(5);

  const seen: string[] = [];
  let cursor: string | null | undefined;
  do {
    const input = cursor ? { ...week, limit: 2, cursor } : { ...week, limit: 2 };
    const page = await fixture.call("list_calendar_events", input, turn);
    expect(page.items.length).toBeLessThanOrEqual(2);
    seen.push(...page.items.map((item) => item.entityId));
    cursor = page.nextCursor;
  } while (cursor);
  expect(seen).toEqual(all.items.map((item) => item.entityId));

  const first = await fixture.call("list_calendar_events", { ...week, limit: 2 }, turn);
  expect(
    await rejection(
      fixture.call(
        "list_calendar_events",
        { ...week, limit: 2, query: "a", cursor: first.nextCursor! },
        turn,
      ),
    ),
  ).toBeInstanceOf(ValidationError);
});

test("listed events name the other people invited, without the owner and rooms", async () => {
  const { fixture, turn, alice } = await setup();
  const owner = await f.forSession("alice", f.orgA);
  const { result: known } = await owner.contacts.createContact({ displayName: "Dana Smith" });
  await owner.contacts.mutateContactDetail({
    action: "addIdentifier",
    organizationId: f.orgA,
    contactEntityId: known.entityId,
    type: "email",
    value: "Dana@acme.test",
    label: "Work",
    isPrimary: true,
  });
  await syncCalendarEvents(f.db, alice.entityId, [
    providerEvent({
      providerEventId: "review",
      title: "Review",
      attendees: [
        providerAttendee("alice@example.com", { isSelf: true }),
        providerAttendee("zoe@acme.test"),
        providerAttendee("bob@example.com", { displayName: "Bob" }),
        providerAttendee("dana@acme.test", { displayName: "Dana Smith" }),
        providerAttendee("room-4@acme.test", { isResource: true }),
      ],
    }),
    providerEvent({
      providerEventId: "focus",
      title: "Focus",
      startsAt: "2026-01-01T08:00:00.000Z",
      endsAt: "2026-01-01T09:00:00.000Z",
    }),
  ]);
  const events = await fixture.call("list_calendar_events", week, turn);
  expect(events.items.map((item) => [item.title, item.people])).toEqual([
    ["Focus", []],
    [
      "Review",
      [
        { name: "Bob", email: "bob@example.com", who: "teammate" },
        { name: "Dana Smith", email: "dana@acme.test", who: "contact" },
        { name: null, email: "zoe@acme.test", who: "unknown" },
      ],
    ],
  ]);
});

test("a preview of ten teammates flags an eleventh invitee visible in event details", async () => {
  const { fixture, turn, alice } = await setup();
  const team = Array.from({ length: 10 }, (_, i) => ({
    id: `team-${i}`,
    name: `Member ${i}`,
    email: `team-${i}@example.com`,
    emailVerified: true,
  }));
  await f.db.insert(user).values(team);
  await f.db
    .insert(member)
    .values(team.map(({ id }) => ({ id, userId: id, organizationId: f.orgA })));
  const attendees = [
    providerAttendee("alice@example.com", { isSelf: true }),
    providerAttendee("room@example.com", { isResource: true }),
    ...team.map(({ email }) => providerAttendee(email)),
  ];
  await syncCalendarEvents(f.db, alice.entityId, [
    providerEvent({ providerEventId: "team", title: "Team", attendees }),
    providerEvent({
      providerEventId: "review",
      title: "Review",
      attendees: [...attendees, providerAttendee("zoe@outside.test")],
    }),
  ]);
  const { items } = await fixture.call("list_calendar_events", week, turn);
  const internal = items.find((item) => item.title === "Team")!;
  const review = items.find((item) => item.title === "Review")!;
  expect(internal.people.map((person) => person.who)).toEqual(team.map(() => "teammate"));
  expect(review.people).toEqual(internal.people);
  expect(internal.peopleTruncated).toBe(false);
  expect(review.peopleTruncated).toBe(true);
  const event = await fixture.call("get_records", { recordId: review.entityId }, turn);
  expect(
    detail("calendar_event", event)
      .attendees.filter((a) => a.role === "external")
      .map((a) => a.email),
  ).toEqual(["zoe@outside.test"]);
});

test("a search names the calendars in it that are not syncing", async () => {
  const { fixture, turn, alice } = await setup();
  const second = await connectCalendar(f.db, {
    userId: "alice",
    organizationId: f.orgA,
    calendar: { providerCalendarId: "home@example.com", name: "Home", isPrimary: false },
  });
  await f.db
    .update(calendars)
    .set({ syncStatus: "active" })
    .where(eq(calendars.entityId, alice.entityId));
  await f.db
    .update(calendars)
    .set({ syncStatus: "reauth_required" })
    .where(eq(calendars.entityId, second.calendar.entityId));
  const stale = [{ name: "Home", syncStatus: "reauth_required" as const }];
  expect((await fixture.call("list_calendar_events", week, turn)).outOfDateCalendars).toEqual(
    stale,
  );
  expect(
    (
      await fixture.call(
        "list_calendar_events",
        { ...week, calendarEntityIds: [alice.entityId] },
        turn,
      )
    ).outOfDateCalendars,
  ).toEqual([]);
});

test("calendar tools need the calendar app", async () => {
  const { fixture, turn } = await setup();
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(
      and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "calendar")),
    );
  expect(await rejection(fixture.call("list_calendars", {}, turn))).toBeInstanceOf(
    AppDisabledError,
  );
  expect(await rejection(fixture.call("list_calendar_events", week, turn))).toBeInstanceOf(
    AppDisabledError,
  );
});
