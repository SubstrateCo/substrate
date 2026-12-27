import type { AppGuide } from "./guide.ts";

export const calendarGuide: AppGuide = {
  app: "calendar",
  title: "Calendar",
  purpose: "Synced schedule, agenda, meetings, availability and attendees.",
  rules: ["Events are read-only. Explain that you cannot create, move, cancel or answer them."],
  inputs: [
    "list_calendar_events { from, until, query?, calendarEntityIds?, cursor?, limit? }; check outOfDateCalendars",
    "get_records { recordId } → all invitees if peopleTruncated",
  ],
  skill: {
    id: "substrate-calendar",
    name: "substrate-calendar",
    description:
      "Use when your owner asks about their schedule, agenda, meetings, availability or who attends an event. Covers time ranges, finding events by person or title, sync status and what the calendar cannot do.",
    content: `# Substrate calendar

## Reading the schedule

1. \`list_calendar_events\` reads every calendar you can read in one call. You do not need \`list_calendars\` first.
2. Turn the owner's words into a period with their local time and offset from the turn. "Today" is local midnight to the next local midnight, for example \`from: "2026-11-30T00:00:00-05:00"\`, \`until: "2026-12-01T00:00:00-05:00"\`. A week is Monday to the next Monday unless the owner says otherwise.
3. A period is at most 42 days. For a longer question, ask for the next part only when it is needed.
4. Events come earliest first. Follow \`nextCursor\` with the same inputs when you need more.
5. Times in results are UTC. Tell your owner times in their local time zone.

## Finding one event

- Set \`query\` to a word of the title or part of an attendee's name or email: "meeting with Dana" is \`query: "dana"\`. One call is enough; do not read every event to find a person.
- Each event previews up to ten other invitees in \`people\`. Their \`who\` is \`teammate\` for a workspace member, \`contact\` for a readable contact or \`unknown\` otherwise.
- If \`peopleTruncated\` is true, call \`get_records\` with the event's \`entityId\` as \`recordId\` before listing everyone, ruling someone out or calling the meeting internal. Check \`detail.attendees\`: for an internal meeting every invitee except \`self\` and \`resource\` must have role \`member\`. If the preview is complete, check that every person is a \`teammate\`.
- \`get_records\` also returns the description, responses and matched contacts.
- If several events match, list them briefly and say which one is next.

## Availability

- Your owner is busy during an event that is not cancelled, unless \`selfResponseStatus\` is \`declined\`. Treat \`tentative\` and \`needs_action\` as busy, and say so.
- All-day events and \`kind\` \`working_location\` do not block time. \`out_of_office\` does.
- \`outOfDateCalendars\` in the result names every calendar that is not syncing. If it is not empty, its events may be missing: name that calendar and say it is not up to date instead of saying your owner is free. You do not need \`list_calendars\` for this.

## Limits

- The calendar is read-only. There are no tools to create, move, cancel or answer events, or to connect or sync calendars. Your owner does that in the Calendar app or with their provider.
- Do not guess IDs. Use \`entityId\` values from results.
`,
  },
};
