import type { ScreenCaptureFailure } from "@substrate/contracts/desktop/media-ipc";
import type { meetingQualityInput, MeetingSourceState } from "@substrate/contracts/meetings";

import type { MeetingFallback } from "./fallback";
import type { MeetingMediaMetrics } from "./stats";
import type { PartyTracks } from "partytracks/client";
import type { z } from "zod";

export type MediaSource = keyof MeetingSourceState;
export type CameraQuality = z.output<typeof meetingQualityInput>["tracks"][number]["quality"];
export interface AudioEnergySample {
  id: string;
  energy: number;
  duration: number;
}
export interface SpeakingAudioReading {
  direction: "send" | "receive";
  participantId?: string;
  trackId: string;
  energy?: number;
  duration?: number;
}
export interface RemotePublication {
  id: string;
  participantId: string;
  source: MediaSource;
  enabled: boolean;
  media?: { sessionId: string; trackName: string; location: "remote" };
}
export interface ReceiverDemand {
  participantId: string;
  source: MediaSource;
  quality?: CameraQuality;
}
export type MeetingTracks = Pick<PartyTracks, "session$" | "push" | "pull"> & {
  history: EventTarget;
};

/** Application policy and membership stay outside the SDK's media lifecycle. */
export interface MeetingMediaSignaling {
  createTracks(this: void, iceServers: RTCIceServer[], headers: Headers): MeetingTracks;
  getIceServers?(this: void): Promise<RTCIceServer[]>;
  discardSession(this: void, sessionId: string): Promise<void>;
  /** `sending` names this connection's own publications that already send media. */
  setReceiverDemand(
    this: void,
    demand: ReceiverDemand[],
    sending: string[],
    sources: MeetingSourceState,
  ): Promise<void>;
}
export interface MeetingMediaDemand {
  receivers: ReceiverDemand[];
  sending: string[];
  sources: MeetingSourceState;
}
interface LocalMediaState {
  intended: boolean;
  track: MediaStreamTrack | null;
  published: boolean;
}
export interface MeetingMediaState {
  metrics?: MeetingMediaMetrics;
  receptionErrors?: string[];
  local: Record<MediaSource, LocalMediaState>;
  /** `stale` keeps the last media of a participant's source until its replacement arrives. */
  remote: { publication: RemotePublication; track: MediaStreamTrack; stale?: boolean }[];
  /**
   * Transport health only. "connecting" is the first setup, "reconnecting" recovers or replaces a
   * transport that worked, and "error" means automatic recovery stopped.
   */
  connection: "idle" | "connecting" | "reconnecting" | "connected" | "error" | "left";
  /** Only messages the user can act on. */
  error: string | null;
}
export type MeetingActiveConnectionState = Exclude<
  MeetingMediaState["connection"],
  "idle" | "left"
>;
export type MediaRecoveryReason =
  | "publication-stall"
  | "reception-stall"
  | "close-stall"
  | "connect-stall"
  | "session-id-missing"
  | "stale-ice"
  | "sdk-replaced"
  | "manual";
export interface MediaRecoveryEvent {
  at: number;
  reason: MediaRecoveryReason;
  connectionState?: RTCPeerConnectionState;
  iceConnectionState?: RTCIceConnectionState;
}
export interface MeetingMediaEnvironment {
  createFallback?(this: void, source: MediaSource): MeetingFallback;
  devices: Pick<
    MediaDevices,
    | "getUserMedia"
    | "getDisplayMedia"
    | "enumerateDevices"
    | "addEventListener"
    | "removeEventListener"
  >;
  beginScreenCapture?(): Promise<boolean>;
  getScreenCaptureFailure?(): Promise<ScreenCaptureFailure | null>;
}
