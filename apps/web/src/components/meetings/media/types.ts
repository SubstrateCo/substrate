import type { ScreenCaptureFailure } from "@substrate/contracts/desktop/media";

import type { PartyTracks } from "partytracks/client";

export type MediaSource = "microphone" | "camera" | "screen";
export type CameraQuality = "high" | "low";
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
  setReceiverDemand(this: void, demand: ReceiverDemand[]): Promise<void>;
}
interface LocalMediaState {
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
  beginScreenCapture?(): Promise<boolean>;
  getScreenCaptureFailure?(): Promise<ScreenCaptureFailure | null>;
}
