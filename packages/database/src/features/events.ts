import { createEventBus } from "@substrate/events";

import { registerActivityListeners, type ActivityEvents } from "./activity/event-handlers";
import { registerAdmissionListeners } from "./agent-work/admission/event-listeners";
import { registerAgentListeners, type AgentEvents } from "./agents/events/lifecycle";
import { registerCalendarListeners, type CalendarEvents } from "./calendar/completion/events";
import {
  registerInteractionListeners,
  type InteractionEvents,
} from "./context/interactions/interaction-activity";
import { registerMessageListeners, type MessageEvents } from "./messaging/messages/event-handlers";
import {
  registerMembershipListeners,
  type MembershipEvents,
} from "./organizations/membership-events";
import { registerTaskListeners, type TaskEvents } from "./tasks/event-handlers";

export type ApplicationEvents = ActivityEvents &
  AgentEvents &
  CalendarEvents &
  InteractionEvents &
  MessageEvents &
  MembershipEvents &
  TaskEvents;

/** Trusted backend listeners share the writer's transaction. A rejection aborts the write. */
export const applicationEvents = createEventBus<ApplicationEvents>();
export type ApplicationEventBus = typeof applicationEvents;

// Validate message references before routing. Admit responsible agents before notifying assignees.
registerMessageListeners(applicationEvents);
registerAdmissionListeners(applicationEvents);
registerActivityListeners(applicationEvents);
registerAgentListeners(applicationEvents);
registerCalendarListeners(applicationEvents);
registerInteractionListeners(applicationEvents);
registerMembershipListeners(applicationEvents);
registerTaskListeners(applicationEvents);
