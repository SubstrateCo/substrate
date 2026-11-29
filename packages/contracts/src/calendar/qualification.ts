import {
  type AttendeeResponseStatus,
  type CalendarEventKind,
  type CalendarEventStatus,
  type CalendarEventVisibility,
} from "./providers.ts";
import { maxMeetingPeople } from "./sync.ts";
import { type MeetingSkipReason } from "./views.ts";

export interface QualificationInput {
  calendar: {
    recordsInteractions: boolean;
    interactionsFrom: Date;
    /** The calendar is another member's, shared with the owner, such as their primary calendar. */
    belongsToAnotherMember: boolean;
  };
  event: {
    kind: CalendarEventKind;
    status: CalendarEventStatus;
    allDay: boolean;
    visibility: CalendarEventVisibility;
    endsAt: Date;
  };
  /**
   * `isSelf` is the provider's flag for the calendar this copy is on. `isOwner` marks the
   * calendar owner, which differs from `isSelf` on a calendar another member shared.
   */
  attendees: {
    responseStatus: AttendeeResponseStatus;
    isSelf: boolean;
    isOwner: boolean;
    isResource: boolean;
  }[];
  now: Date;
}

export type Qualification =
  | { state: "upcoming" }
  | { state: "eligible" }
  | { state: "skipped"; reason: MeetingSkipReason };

/** The number of people in a meeting: attendees who are not rooms, plus the owner if unlisted. */
export function meetingPeopleCount(attendees: QualificationInput["attendees"]) {
  const people = attendees.filter((attendee) => !attendee.isResource);
  return people.length + (people.some((attendee) => attendee.isOwner) ? 0 : 1);
}

/**
 * Whether the owner was in the meeting. Providers leave the owner out of an invite that names only
 * them, so an unlisted owner attended, unless the copy is clearly another member's calendar.
 */
function ownerAttendance({
  calendar,
  attendees,
}: Pick<QualificationInput, "calendar" | "attendees">) {
  const owner = attendees.find((attendee) => attendee.isOwner);
  if (owner) return owner.responseStatus === "declined" ? "declined" : "attended";
  const othersCalendar =
    calendar.belongsToAnotherMember || attendees.some((attendee) => attendee.isSelf);
  return othersCalendar ? "absent" : "attended";
}

/**
 * Whether a meeting may create contacts and interactions. This covers the event and the calendar;
 * the caller still skips attendees who are the owner, rooms, decliners, or organization members.
 */
export function qualifyMeeting({
  calendar,
  event,
  attendees,
  now,
}: QualificationInput): Qualification {
  const skip = (reason: MeetingSkipReason) => ({ state: "skipped", reason }) as const;
  if (event.status === "cancelled") return skip("cancelled");
  if (event.kind !== "default") return skip("not_a_meeting");
  if (event.allDay) return skip("all_day");
  if (event.visibility === "private" || event.visibility === "confidential") return skip("private");
  const attendance = ownerAttendance({ calendar, attendees });
  if (attendance === "declined") return skip("owner_declined");
  if (attendance === "absent") return skip("owner_not_attending");
  const people = meetingPeopleCount(attendees);
  if (people < 2) return skip("no_other_people");
  if (people > maxMeetingPeople) return skip("too_many_people");
  if (!calendar.recordsInteractions) return skip("interactions_off");
  if (event.endsAt < calendar.interactionsFrom) return skip("before_interactions_from");
  if (event.endsAt > now) return { state: "upcoming" };
  return { state: "eligible" };
}
