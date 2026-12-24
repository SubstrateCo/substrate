import type { ApplicationEventBus } from "../../events";
import { recordMeetingContacts, type MeetingUpdated } from "./completion";

export type CalendarEvents = { "meeting.updated": MeetingUpdated };

export function registerCalendarListeners(bus: ApplicationEventBus) {
  bus.on("meeting.updated", recordMeetingContacts);
}
