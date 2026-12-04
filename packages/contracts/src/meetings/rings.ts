import { meetingParticipantInput, meetingTargetInput } from "./meetings.ts";
import { organizationId } from "../workspace.ts";
import { z } from "zod";

export const meetingRingStates = [
  "pending",
  "accepted",
  "declined",
  "cancelled",
  "expired",
] as const;
export type MeetingRingState = (typeof meetingRingStates)[number];
export const meetingRingRequestOperations = ["meetings.ring"] as const;

export const meetingRingCreateInput = meetingParticipantInput.extend({
  targetActorId: z.uuid(),
  requestId: z.uuid(),
});
export const meetingRingInboxInput = z.object({ organizationId });
export const meetingRingListInput = meetingTargetInput.extend({ callId: z.uuid() });
export const meetingRingCancelInput = meetingRingInboxInput.extend({ ringId: z.uuid() });
export const meetingRingRespondInput = meetingRingCancelInput.extend({
  response: z.enum(["accepted", "declined"]),
});

export type MeetingRing = {
  id: string;
  conversationId: string;
  threadId?: string;
  callId: string;
  callerActorId: string;
  targetActorId: string;
  callerDisplayName: string;
  state: MeetingRingState;
  createdAt: string;
  expiresAt: string;
};
