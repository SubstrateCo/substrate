import {
  contactInteractions,
  interactionParticipants,
} from "../../../core/contacts/interactions/interactions.schema";
import { contactIdentifiers } from "../../../core/contacts/schema";
import { isUniqueViolation } from "../../../errors";
import {
  enableCalendar,
  insertCalendar,
  insertMeeting,
} from "../../../testing/calendar-completion";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { calendarEvents } from "../schema";
import { recordMeetingInteractions } from "./completion";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

// Alice shares her primary calendar with Bob. Google marks Alice as self on every copy of her
// calendar, including the one Bob connects, because self names the calendar's own person.
const f = setupDatabase();
const now = new Date("2026-11-20T12:00:00Z");
const nothing = { interactionEntityIds: [], createdContactEntityIds: [] };

const record = (eventEntityId: string) =>
  recordMeetingInteractions(f.db, { organizationId: f.orgA, eventEntityId, now });
const bob = () => ({ userId: "bob", actorEntityId: f.bob });
const recordedAt = async (eventEntityId: string) =>
  (
    await f.db
      .select({ at: calendarEvents.interactionsRecordedAt })
      .from(calendarEvents)
      .where(eq(calendarEvents.entityId, eventEntityId))
  )[0]!.at;
const interactionsWith = async (email: string) =>
  f.db
    .select({
      entityId: contactInteractions.entityId,
      by: contactInteractions.createdByActorEntityId,
    })
    .from(contactInteractions)
    .innerJoin(
      interactionParticipants,
      eq(interactionParticipants.interactionEntityId, contactInteractions.entityId),
    )
    .innerJoin(
      contactIdentifiers,
      eq(contactIdentifiers.contactEntityId, interactionParticipants.contactEntityId),
    )
    .where(eq(contactIdentifiers.normalizedValue, email));

test("a shared calendar records only the meetings its owner attended, as that owner", async () => {
  await enableCalendar(f);
  const aliceShared = await insertCalendar(f, {
    owner: bob(),
    providerCalendarId: "alice@example.com",
  });
  const withoutBob = await insertMeeting(f, aliceShared, {
    title: "Alice and Jane",
    attendees: [{ email: "jane@client.com" }],
  });
  // An invite that names only Alice reaches her calendar without an attendee list.
  const onlyAlice = await insertMeeting(f, aliceShared, {
    selfEmail: null,
    attendees: [{ email: "organizer@client.com" }],
  });
  expect((await record(withoutBob)).result).toEqual(nothing);
  expect((await record(onlyAlice)).result).toEqual(nothing);
  // They are settled as skipped, so the worker does not claim them again.
  expect(await recordedAt(withoutBob)).not.toBeNull();
  expect(await interactionsWith("jane@client.com")).toEqual([]);

  const withBob = await insertMeeting(f, aliceShared, {
    attendees: [{ email: "jane@client.com" }, { email: "bob@example.com" }],
  });
  const { result } = await record(withBob);
  expect(result.interactionEntityIds).toHaveLength(1);
  // Alice is a teammate, not a new contact, even though this copy marks her as self.
  expect(result.createdContactEntityIds).toHaveLength(1);
  expect(await interactionsWith("jane@client.com")).toEqual([
    { entityId: result.interactionEntityIds[0]!, by: f.bob },
  ]);

  const session = await f.forSession("bob", f.orgA);
  const skipped = await session.calendar.event(withoutBob);
  expect(skipped.outcome).toEqual({ state: "skipped", reason: "owner_not_attending" });
  expect(skipped.selfResponseStatus).toBeNull();
  const attended = await session.calendar.event(withBob);
  expect(
    Object.fromEntries(attended.attendees.map((attendee) => [attendee.email, attendee.role])),
  ).toEqual({
    "alice@example.com": "member",
    "bob@example.com": "self",
    "jane@client.com": "contact",
  });
});

test("every copy of one meeting shares a single interaction for each contact", async () => {
  await enableCalendar(f);
  const alices = await insertCalendar(f, { providerCalendarId: "alice@example.com" });
  const bobs = await insertCalendar(f, { owner: bob(), providerCalendarId: "bob@example.com" });
  const kickoff = { icalUid: "kickoff@client.com", startsAt: new Date("2026-11-10T10:00:00Z") };
  const people = (self: string) =>
    ["alice@example.com", "bob@example.com", "jane@client.com"].map((email) => ({
      email,
      isSelf: email === self,
    }));
  const onAlice = await insertMeeting(f, alices, {
    ...kickoff,
    attendees: people("alice@example.com"),
  });
  const onBob = await insertMeeting(f, bobs, { ...kickoff, attendees: people("bob@example.com") });
  const nextWeek = await insertMeeting(f, bobs, {
    icalUid: kickoff.icalUid,
    startsAt: new Date("2026-11-17T10:00:00Z"),
    endsAt: new Date("2026-11-17T10:30:00Z"),
    attendees: people("bob@example.com"),
  });

  const first = await record(onAlice);
  expect(first.result.interactionEntityIds).toHaveLength(1);
  expect((await record(onBob)).result).toEqual(nothing);
  expect(await interactionsWith("jane@client.com")).toEqual([
    { entityId: first.result.interactionEntityIds[0]!, by: f.alice },
  ]);
  // Bob's copy shows the meeting as recorded, through the interaction Alice's copy made.
  const fromBob = await (await f.forSession("bob", f.orgA)).calendar.event(onBob);
  expect(fromBob.outcome).toEqual({ state: "recorded" });
  expect(fromBob.interactions.map((item) => item.entityId)).toEqual(
    first.result.interactionEntityIds,
  );
  // The next instance of the series is another meeting.
  expect((await record(nextWeek)).result.interactionEntityIds).toHaveLength(1);
  expect(await interactionsWith("jane@client.com")).toHaveLength(2);
});

test("the database refuses a second interaction for the same contact and meeting", async () => {
  await enableCalendar(f);
  const alices = await insertCalendar(f);
  const meeting = await insertMeeting(f, alices, {
    icalUid: "kickoff@client.com",
    attendees: [{ email: "jane@client.com" }],
  });
  const [recorded] = (await record(meeting)).result.interactionEntityIds;
  const [row] = await f.db
    .select()
    .from(contactInteractions)
    .where(eq(contactInteractions.entityId, recorded!));
  const error = await rejection(
    f.db.insert(contactInteractions).values({ ...row!, entityId: crypto.randomUUID() }),
  );
  expect(isUniqueViolation(error, "contact_interactions_org_source_unique")).toBe(true);
});
