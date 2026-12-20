/** Provider-owned event fields whose edits record names only, never provider values. */
export const calendarEventActivityFields = [
  "title",
  "description",
  "kind",
  "status",
  "startsAt",
  "endsAt",
  "allDay",
  "location",
  "conferenceUrl",
  "icalUid",
  "htmlLink",
  "visibility",
  "timeZone",
  "recurringEventId",
] as const;

export const calendarEventActivityFieldLabels = {
  status: "Status",
  startsAt: "Start time",
  endsAt: "End time",
  allDay: "All day",
  location: "Location",
  conferenceUrl: "Conference link",
  icalUid: "Calendar UID",
  htmlLink: "Event link",
  visibility: "Visibility",
  timeZone: "Time zone",
  recurringEventId: "Recurring event",
} as const;
