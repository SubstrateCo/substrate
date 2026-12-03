import type { ScreenCaptureFailure } from "@substrate/contracts/desktop/media";

export type MediaSource = "microphone" | "camera" | "screen";
export type MediaDirection = "send" | "receive";
export type CameraQuality = "high" | "low";

export interface AudioEnergySample {
  id: string;
  energy: number;
  duration: number;
}

export interface MediaDescription {
  type: "offer" | "answer";
  sdp: string;
}

export interface MediaTrackResult {
  id?: string;
  mid?: string;
  trackName?: string;
  errorCode?: string;
  errorDescription?: string;
}

export interface MediaExchange {
  sessionDescription?: MediaDescription;
  requiresImmediateRenegotiation?: boolean;
  tracks?: MediaTrackResult[];
  errorCode?: string;
  errorDescription?: string;
}

export interface RemotePublication {
  id: string;
  participantId: string;
  source: MediaSource;
}

export interface ReceiverDemand {
  participantId: string;
  source: MediaSource;
  quality?: CameraQuality;
}

export interface ReceiverDemandResult {
  closedPublications: { connectionId: string; mid: string }[];
}

/** The adapter authenticates all calls; only the server may authorize publication demand. */
export interface MeetingMediaSignaling {
  getIceServers?(this: void): Promise<RTCIceServer[]>;
  createSession(
    this: void,
    direction: MediaDirection,
    generation: number,
  ): Promise<{ sessionId: string }>;
  addTracks(
    this: void,
    sessionId: string,
    request: {
      sessionDescription?: MediaDescription;
      tracks: (
        | { location: "local"; mid: string; source: MediaSource }
        | { location: "remote"; trackId: string; quality?: CameraQuality }
      )[];
    },
  ): Promise<MediaExchange>;
  setQuality(
    this: void,
    sessionId: string,
    tracks: { mid: string; quality: CameraQuality }[],
  ): Promise<void>;
  renegotiate(
    this: void,
    sessionId: string,
    sessionDescription: MediaDescription,
  ): Promise<MediaExchange>;
  closeTracks(
    this: void,
    sessionId: string,
    request: { tracks: { mid: string }[]; force: true },
  ): Promise<Pick<MeetingClosureResult, "status" | "canReopen" | "retryAfterMs">>;
  /** Withdraw discovery and server ownership. SFU sessions expire after the PC closes. */
  discardSession(this: void, sessionId: string): Promise<void>;
  setReceiverDemand(this: void, demand: ReceiverDemand[]): Promise<ReceiverDemandResult>;
}

export interface LocalMediaState {
  intended: boolean;
  track: MediaStreamTrack | null;
  published: boolean;
}

export interface MeetingMediaState {
  local: Record<MediaSource, LocalMediaState>;
  remote: { publication: RemotePublication; track: MediaStreamTrack }[];
  connection: "idle" | "connecting" | "connected" | "error" | "left";
  error: string | null;
}

export interface MeetingMediaEnvironment {
  devices: Pick<
    MediaDevices,
    | "getUserMedia"
    | "getDisplayMedia"
    | "enumerateDevices"
    | "addEventListener"
    | "removeEventListener"
  >;
  beginScreenCapture?(): Promise<void>;
  getScreenCaptureFailure?(): Promise<ScreenCaptureFailure | null>;
  createPeerConnection(iceServers?: RTCIceServer[]): RTCPeerConnection;
}
import type { MeetingClosureResult } from "@substrate/contracts/meetings";
