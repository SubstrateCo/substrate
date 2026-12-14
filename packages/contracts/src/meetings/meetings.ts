import { organizationId } from "../workspace.ts";
import { z } from "zod";

export type MeetingConversationKind = "channel" | "dm" | "group";
export type MeetingMediaService = "sfu" | "turn";

/** Sidebar preview across a conversation's live calls, including thread calls. */
export type ConversationCallSummary = {
  conversationId: string;
  participantCount: number;
  participants: { actorId: string; name: string; image: string | null }[];
};

export const meetingTargetInput = z.object({
  organizationId,
  conversationId: z.uuid(),
  threadId: z.uuid().optional(),
  callId: z.uuid().optional(),
});
export const meetingDurationMinutes = z.union([
  z.literal(5),
  z.literal(10),
  z.literal(15),
  z.literal(30),
  z.literal(60),
]);
export type MeetingDurationMinutes = z.infer<typeof meetingDurationMinutes>;
export const meetingJoinInput = meetingTargetInput.extend({
  durationMinutes: meetingDurationMinutes.optional(),
});
export const meetingParticipantInput = meetingTargetInput.extend({
  callId: z.uuid(),
  participantId: z.uuid(),
});
export const meetingExtraMinutes = [1, 5, 10] as const;
export type MeetingExtraMinutes = (typeof meetingExtraMinutes)[number];
export const meetingExtendInput = meetingParticipantInput.extend({
  minutes: z.union([z.literal(1), z.literal(5), z.literal(10)]),
});
const meetingDirection = z.enum(["send", "receive", "duplex"]);
export type MeetingDirection = z.infer<typeof meetingDirection>;
export const meetingSessionInput = meetingParticipantInput.extend({ direction: meetingDirection });
export const meetingConnectionInput = meetingSessionInput.extend({ connectionId: z.uuid() });
export const meetingTrackKind = z.enum(["audio", "video", "screen"]);
export type MeetingTrackKind = z.infer<typeof meetingTrackKind>;
export const meetingSourceState = z.object({
  microphone: z.boolean(),
  camera: z.boolean(),
  screen: z.boolean(),
});
export type MeetingSourceState = z.infer<typeof meetingSourceState>;
export const meetingHeartbeatInput = meetingParticipantInput.extend({
  sources: meetingSourceState,
  /** Receiver is ready before it asks anyone to publish. */
  receiveAudio: z.boolean(),
  receiveVideo: z.boolean(),
  receiveScreen: z.boolean(),
  demands: z
    .array(
      z.object({
        participantId: z.uuid(),
        kind: meetingTrackKind,
      }),
    )
    .max(300)
    .default([]),
  /** Provider track names of this participant's pushes that have started sending media. */
  sending: z.array(z.string().min(1).max(256)).max(8).optional(),
});
export const meetingCallInput = meetingTargetInput.extend({ callId: z.uuid() });
export const meetingDescription = z.object({
  type: z.enum(["offer", "answer"]),
  sdp: z.string().min(1).max(200_000),
});
export const meetingOffer = meetingDescription.extend({ type: z.literal("offer") });
export const meetingAnswer = meetingDescription.extend({ type: z.literal("answer") });
export const meetingPublishInput = meetingParticipantInput.extend({
  connectionId: z.uuid(),
  sessionDescription: meetingOffer,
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
  sessionDescription: meetingAnswer,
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
  sources: MeetingSourceState;
};
type MeetingTrack = {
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
    endsAt?: string;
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
export type MeetingIceServer = { urls: string[]; username?: string; credential?: string };
export type MeetingMediaResult = {
  sessionDescription?: z.infer<typeof meetingDescription>;
  requiresImmediateRenegotiation: boolean;
  tracks: { id: string; mid?: string; kind: MeetingTrackKind }[];
};
