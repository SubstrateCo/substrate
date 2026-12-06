import {
  contactInteractions,
  interactionParticipants,
} from "../../../core/contacts/interactions/interactions.schema";
import { contactIdentifiers } from "../../../core/contacts/schema";
import { entities } from "../../../core/entities/schema";
import { postgresErrorCode, violatedConstraint } from "../../../errors";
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

const kickoff = { icalUid: "kickoff@client.com", startsAt: new Date("2026-11-10T10:00:00Z") };
const people = (self: string) =>
  ["alice@example.com", "bob@example.com", "jane@client.com"].map((email) => ({
    email,
    isSelf: email === self,
  }));

test("each member in a meeting records their own interaction with its contacts", async () => {
  await enableCalendar(f);
  const alices = await insertCalendar(f, { providerCalendarId: "alice@example.com" });
  const bobs = await insertCalendar(f, { owner: bob(), providerCalendarId: "bob@example.com" });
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

  const [alicesInteraction] = (await record(onAlice)).result.interactionEntityIds;
  const [bobsInteraction] = (await record(onBob)).result.interactionEntityIds;
  expect(bobsInteraction).toBeDefined();
  expect(bobsInteraction).not.toBe(alicesInteraction);
  expect(await interactionsWith("jane@client.com")).toEqual(
    expect.arrayContaining([
      { entityId: alicesInteraction!, by: f.alice },
      { entityId: bobsInteraction!, by: f.bob },
    ]),
  );
  // Each copy of the event shows only its owner's interaction.
  const fromBob = await (await f.forSession("bob", f.orgA)).calendar.event(onBob);
  expect(fromBob.outcome).toEqual({ state: "recorded" });
  expect(fromBob.interactions.map((item) => item.entityId)).toEqual([bobsInteraction!]);
  const fromAlice = await (await f.forSession("alice", f.orgA)).calendar.event(onAlice);
  expect(fromAlice.interactions.map((item) => item.entityId)).toEqual([alicesInteraction!]);
  // The next instance of the series is another meeting.
  expect((await record(nextWeek)).result.interactionEntityIds).toHaveLength(1);
  expect(await interactionsWith("jane@client.com")).toHaveLength(3);
});

test("one member's copies of a meeting share that member's interaction", async () => {
  await enableCalendar(f);
  const bobs = await insertCalendar(f, { owner: bob(), providerCalendarId: "bob@example.com" });
  const aliceShared = await insertCalendar(f, {
    owner: bob(),
    providerCalendarId: "alice@example.com",
  });
  const onBob = await insertMeeting(f, bobs, { ...kickoff, attendees: people("bob@example.com") });
  const onShared = await insertMeeting(f, aliceShared, {
    ...kickoff,
    attendees: people("alice@example.com"),
  });

  const [interaction] = (await record(onBob)).result.interactionEntityIds;
  expect((await record(onShared)).result).toEqual(nothing);
  expect(await interactionsWith("jane@client.com")).toEqual([
    { entityId: interaction!, by: f.bob },
  ]);
  const fromShared = await (await f.forSession("bob", f.orgA)).calendar.event(onShared);
  expect(fromShared.interactions.map((item) => item.entityId)).toEqual([interaction!]);
});

test("the database refuses a second interaction for the same member and meeting", async () => {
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
  const copy = async (createdByActorEntityId: string) => {
    const entityId = crypto.randomUUID();
    await f.db.insert(entities).values({
      entityId,
      organizationId: f.orgA,
      entityType: "contact_interaction",
      accessEntityId: entityId,
      title: "Copy",
    });
    return f.db.insert(contactInteractions).values({ ...row!, entityId, createdByActorEntityId });
  };
  const error = await rejection(copy(f.alice));
  expect(postgresErrorCode(error)).toBe("23505");
  expect(violatedConstraint(error)).toBe("contact_interactions_org_actor_source_unique");
  // Another member's interaction for the same meeting is allowed.
  await copy(f.bob);
});
