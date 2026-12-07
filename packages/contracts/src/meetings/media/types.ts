/// <reference lib="dom" />
import type { ScreenCaptureFailure } from "../../desktop/media/media.ts";
import type { PartyTracks } from "partytracks/client";

export type MediaSource = "microphone" | "camera" | "screen";
export type CameraQuality = "high" | "low";
/** Shown on a participant's tile while their media connects. */
export type MeetingParticipantConnection = "connecting" | "reconnecting";
export interface AudioEnergySample {
  id: string;
  energy: number;
  duration: number;
}
export interface RemotePublication {
  id: string;
  participantId: string;
  source: MediaSource;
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
  setReceiverDemand(this: void, demand: ReceiverDemand[], sending: string[]): Promise<void>;
}
export interface MeetingMediaDemand {
  receivers: ReceiverDemand[];
  sending: string[];
}
interface LocalMediaState {
  intended: boolean;
  track: MediaStreamTrack | null;
  published: boolean;
}
export interface MeetingMediaState {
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
/**
 * The capture devices of one platform: the browser's `navigator.mediaDevices`, or React Native
 * WebRTC's. The desktop app adds its screen capture picker.
 */
export interface MeetingMediaEnvironment {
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
