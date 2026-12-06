import { organizationId } from "../workspace.ts";
import { z } from "zod";

export const meetingTargetInput = z.object({
  organizationId,
  conversationId: z.uuid(),
  threadId: z.uuid().optional(),
  callId: z.uuid().optional(),
});
export const meetingParticipantInput = meetingTargetInput.extend({
  callId: z.uuid(),
  participantId: z.uuid(),
});
export const meetingDirection = z.enum(["send", "receive", "duplex"]);
export type MeetingDirection = z.infer<typeof meetingDirection>;
export const meetingSessionInput = meetingParticipantInput.extend({ direction: meetingDirection });
export const meetingConnectionInput = meetingSessionInput.extend({ connectionId: z.uuid() });
export const meetingHeartbeatInput = meetingParticipantInput.extend({
  /** Receiver is ready before it asks anyone to publish. */
  receiveAudio: z.boolean(),
  receiveVideo: z.boolean(),
  receiveScreen: z.boolean(),
  demands: z
    .array(
      z.object({
        participantId: z.uuid(),
        kind: z.enum(["audio", "video", "screen"]),
      }),
    )
    .max(300)
    .default([]),
  /** Provider track names of this participant's pushes that have started sending media. */
  sending: z.array(z.string().min(1).max(256)).max(8).optional(),
});
export const meetingRemoveInput = meetingTargetInput.extend({
  callId: z.uuid(),
  participantId: z.uuid(),
});
export const meetingEndInput = meetingTargetInput.extend({ callId: z.uuid() });
export const meetingDescription = z.object({
  type: z.enum(["offer", "answer"]),
  sdp: z.string().min(1).max(200_000),
});
export const meetingTrackKind = z.enum(["audio", "video", "screen"]);
export type MeetingTrackKind = z.infer<typeof meetingTrackKind>;
export const meetingPublishInput = meetingParticipantInput.extend({
  connectionId: z.uuid(),
  sessionDescription: meetingDescription.extend({ type: z.literal("offer") }),
  tracks: z
    .array(
      z.object({
        kind: meetingTrackKind,
        mid: z.string().min(1).max(64),
      }),
    )
    .min(1)
    .max(3),
});
export const meetingSubscribeInput = meetingParticipantInput
  .extend({
    connectionId: z.uuid(),
    trackIds: z.array(z.uuid()).min(1).max(48),
    lowTrackIds: z.array(z.uuid()).max(48).default([]),
  })
  .refine((input) => input.lowTrackIds.every((id) => input.trackIds.includes(id)), {
    message: "Low quality tracks must be requested tracks.",
    path: ["lowTrackIds"],
  });
export const meetingQualityInput = meetingParticipantInput.extend({
  connectionId: z.uuid(),
  tracks: z
    .array(
      z.object({
        trackId: z.uuid(),
        quality: z.enum(["high", "low"]),
      }),
    )
    .min(1)
    .max(48),
});
export const meetingRenegotiateInput = meetingConnectionInput.extend({
  sessionDescription: meetingDescription.extend({ type: z.literal("answer") }),
});
export const meetingCloseInput = meetingConnectionInput.extend({
  /** Publication or subscription IDs returned by media operations. */
  trackIds: z.array(z.uuid()).min(1).max(48),
});
export type MeetingParticipant = {
  id: string;
  actorId: string;
  displayName: string;
  isHost: boolean;
  receiveAudio: boolean;
  receiveVideo: boolean;
  receiveScreen: boolean;
  publishKinds: MeetingTrackKind[];
};
export type MeetingTrack = {
  id: string;
  participantId: string;
  kind: MeetingTrackKind;
  media?: { sessionId: string; trackName: string; location: "remote" };
};
export type MeetingSnapshot = {
  availability: "available" | "unavailable";
  unavailableReason?: string;
  conversationId: string;
  call: null | {
    id: string;
    threadId?: string;
    scopeThreadId?: string;
    hostActorId: string;
    startedAt: string;
    /** Grows with every change to the call. A snapshot with a lower revision is older. */
    revision?: number;
    participants: MeetingParticipant[];
    tracks: MeetingTrack[];
  };
};
export type MeetingJoinResult = {
  participantId: string;
  snapshot: MeetingSnapshot;
  iceServers: MeetingIceServer[];
};
export type MeetingSessionResult = { connectionId: string; direction: MeetingDirection };
export type MeetingClosureResult = {
  status: "closed" | "pending";
  /** Discard fences a whole generation; a fresh direction can open while old cleanup retries. */
  canReopen: boolean;
  retryAfterMs: number;
  snapshot: MeetingSnapshot;
};
export type MeetingIceServer = { urls: string[]; username?: string; credential?: string };
export type MeetingMediaResult = {
  sessionDescription?: z.infer<typeof meetingDescription>;
  requiresImmediateRenegotiation: boolean;
  tracks: { id: string; mid?: string; kind: MeetingTrackKind }[];
};
