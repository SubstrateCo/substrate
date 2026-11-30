import type { AppGuide } from "./guide.ts";

export const calendarGuide: AppGuide = {
  app: "calendar",
  title: "Calendar",
  purpose:
    'Your owner\'s connected calendars and their synced meetings and events. "What is on my schedule", "my agenda", "my next meeting", "am I free on Friday", "when do I meet Dana" and "who is in that call" are about the calendar.',
  rules: [
    "Calendar events are read-only synced copies. You cannot create, move, cancel or answer an event; if your owner asks, say so and do not claim it is done.",
  ],
  inputs: [
    "list_calendar_events { from, until, query?, calendarEntityIds?, cursor?, limit? }; each event has people (the others invited) and the result has outOfDateCalendars",
    "get_record { recordId } → detail",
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
- Each listed event has \`people\`: the others invited, with \`name\`, \`email\` and \`who\`. \`teammate\` is a member of the workspace, \`contact\` is a contact you can read, \`unknown\` is nobody the workspace knows. A meeting with only teammates is internal. Do not look each person up to learn this. Do not read every event to learn who is in it.
- \`get_record { recordId }\` returns the description, the attendees' responses and their matched contacts in \`detail\`. Use it only for one event, when the list lacks what your owner asked.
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
