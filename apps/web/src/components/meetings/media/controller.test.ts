import { MeetingMediaController } from "./controller";
import type {
  MeetingMediaEnvironment,
  MeetingMediaSignaling,
  MeetingTracks,
  RemotePublication,
} from "./types";
import { afterEach, expect, jest, mock, test } from "bun:test";
import type { TrackMetadata } from "partytracks/client";
import { Observable, Subject } from "rxjs";

class Track extends EventTarget {
  id = crypto.randomUUID();
  readyState: MediaStreamTrackState = "live";
  enabled = true;
  muted = false;
  contentHint = "";
  stops = 0;
  deviceId = "";
  constructor(readonly kind = "video") {
    super();
  }
  stop() {
    this.readyState = "ended";
    ++this.stops;
  }
  getSettings() {
    return { deviceId: this.deviceId };
  }
  asTrack() {
    return browserTrack(this);
  }
}
function browserTrack(track: Partial<MediaStreamTrack>) {
  // SAFETY: Test capture implements the lifecycle and settings used by the controller.
  return track as MediaStreamTrack;
}
function device(kind: MediaDeviceKind, deviceId: string): MediaDeviceInfo {
  return { kind, deviceId, label: deviceId, groupId: "", toJSON: () => ({ kind, deviceId }) };
}
function stream(track: Track): MediaStream {
  // SAFETY: The controller reads only tracks from capture streams.
  return { getTracks: () => [track.asTrack()] } as MediaStream;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const controllers: MeetingMediaController[] = [];
afterEach(async () => {
  await Promise.all(controllers.splice(0).map((controller) => controller.leave()));
  jest.useRealTimers();
});
const noDemand = { microphone: false, camera: false, screen: false };
const videoDemand = { ...noDemand, camera: true };

function fixture(joined = true) {
  const captures: Track[] = [];
  const events = new EventTarget();
  const available = [
    device("audioinput", "mic"),
    device("videoinput", "camera-a"),
    device("videoinput", "camera-b"),
  ];
  const devices = {
    getUserMedia: mock(async (constraints: MediaStreamConstraints) => {
      const track = new Track(constraints.audio ? "audio" : "video");
      captures.push(track);
      return stream(track);
    }),
    getDisplayMedia: mock(async () => {
      const track = new Track();
      captures.push(track);
      return stream(track);
    }),
    enumerateDevices: mock(async () => [...available]),
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  };
  const environment: MeetingMediaEnvironment = { devices };
  const instances: {
    headers: Headers;
    ice: RTCIceServer[];
    pc: { connectionState: string; closed: boolean; getSenders(): RTCRtpSender[] };
    pushes: {
      tracks: MediaStreamTrack[];
      encodings: RTCRtpEncodingParameters[][];
      output: Subject<TrackMetadata>;
      closed: boolean;
    }[];
    pulls: {
      metadata?: TrackMetadata;
      qualities: string[];
      output: Subject<MediaStreamTrack>;
      closed: boolean;
    }[];
  }[] = [];
  const signaling: MeetingMediaSignaling = {
    setReceiverDemand: mock(async () => {}),
    discardSession: mock(async () => {}),
    createTracks: mock((ice, headers): MeetingTracks => {
      const peerEvents = new EventTarget();
      const history = new EventTarget();
      const pushes: (typeof instances)[number]["pushes"] = [];
      const pulls: (typeof instances)[number]["pulls"] = [];
      const pc = {
        connectionState: "connected",
        closed: false,
        addEventListener: peerEvents.addEventListener.bind(peerEvents),
        removeEventListener: peerEvents.removeEventListener.bind(peerEvents),
        getSenders: (): RTCRtpSender[] => [],
        getTransceivers: () =>
          pushes.map((push, index) => ({
            mid: String(index),
            sender: { track: push.tracks.at(-1) },
          })),
        getStats: async () => new Map<string, never>(),
      };
      const instance = { ice, headers, pc, pushes, pulls };
      instances.push(instance);
      return {
        history,
        session$: new Observable((subscriber) => {
          const peer: Pick<RTCPeerConnection, "getSenders"> = pc;
          // SAFETY: The SDK test seam supplies the peer lifecycle and event methods used by the controller.
          subscriber.next({
            peerConnection: peer as RTCPeerConnection,
            sessionId: `session-${instances.length}`,
          });
          return () => {
            pc.closed = true;
          };
        }),
        push: (track$, options) =>
          new Observable((subscriber) => {
            const entry: (typeof instance.pushes)[number] = {
              tracks: [],
              encodings: [],
              output: new Subject(),
              closed: false,
            };
            instance.pushes.push(entry);
            const tracks = track$.subscribe((track) => {
              entry.tracks.push(track);
              history.dispatchEvent(new Event("logentry"));
            });
            const encodings = options?.sendEncodings$?.subscribe((value) =>
              entry.encodings.push(value),
            );
            const output = entry.output.subscribe(subscriber);
            return () => {
              entry.closed = true;
              tracks.unsubscribe();
              encodings?.unsubscribe();
              output.unsubscribe();
            };
          }),
        pull: (metadata$, options) =>
          new Observable((subscriber) => {
            const entry: (typeof instance.pulls)[number] = {
              qualities: [],
              output: new Subject(),
              closed: false,
            };
            instance.pulls.push(entry);
            const metadata = metadata$.subscribe((value) => {
              entry.metadata = value;
            });
            const quality = options?.simulcast?.preferredRid$.subscribe((value) => {
              if (value) entry.qualities.push(value);
            });
            const output = entry.output.subscribe(subscriber);
            return () => {
              entry.closed = true;
              metadata.unsubscribe();
              quality?.unsubscribe();
              output.unsubscribe();
            };
          }),
      };
    }),
  };
  const controller = new MeetingMediaController(joined ? signaling : undefined, environment);
  controllers.push(controller);
  return { controller, devices, captures, environment, signaling, instances, available, events };
}

test("prejoin capture stays local until admission and authorized demand", async () => {
  const f = fixture(false);
  await f.controller.setIntent("camera", true);
  expect(f.signaling.createTracks).not.toHaveBeenCalled();
  await f.controller.attachSignaling(f.signaling, []);
  expect(f.signaling.createTracks).not.toHaveBeenCalled();
  await f.controller.updateDemand(videoDemand);
  expect(f.instances[0]?.pushes[0]?.tracks).toEqual([f.captures[0]!.asTrack()]);
});

test("receiver readiness is committed before creating SDK subscriptions", async () => {
  const f = fixture();
  const demand = deferred<void>();
  f.signaling.setReceiverDemand = mock(() => demand.promise);
  const publication: RemotePublication = {
    id: "pub",
    participantId: "other",
    source: "camera",
    media: { sessionId: "native-session", trackName: "native-camera", location: "remote" },
  };
  const pending = f.controller.setSubscriptions([publication], [publication]);
  await Promise.resolve();
  expect(f.instances).toHaveLength(0);
  demand.resolve();
  await pending;
  expect(f.instances[0]!.pulls[0]!.metadata).toEqual(publication.media);
});

test("withdrawing demand stops publishing without stopping local preview", async () => {
  const f = fixture();
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  f.instances[0]!.pushes[0]!.output.next({ trackName: "pub" });
  expect(f.controller.getSnapshot().local.camera.published).toBe(true);
  await f.controller.updateDemand(noDemand);
  expect(f.instances[0]!.pushes[0]!.closed).toBe(true);
  expect(f.captures[0]!.stops).toBe(0);
  expect(f.controller.getSnapshot().local.camera.published).toBe(false);
});

test("device replacement feeds the existing SDK publication, retaining native MID classification", async () => {
  const f = fixture();
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  await f.controller.setDevice("camera", "camera-b");
  expect(f.instances).toHaveLength(1);
  expect(f.instances[0]!.pushes).toHaveLength(1);
  expect(f.instances[0]!.pushes[0]!.tracks).toEqual(f.captures.map((track) => track.asTrack()));
  expect(f.captures[0]!.stops).toBe(1);
  expect(JSON.parse(f.instances[0]!.headers.get("x-substrate-media-sources")!)).toMatchObject({
    "0": "video",
  });
});

test("a failed camera switch does not reset healthy media or stop the current camera", async () => {
  const f = fixture();
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  f.instances[0]!.pushes[0]!.output.next({ trackName: "pub" });
  f.devices.getUserMedia.mockRejectedValueOnce(new DOMException("Busy", "NotReadableError"));
  const error = await f.controller.setDevice("camera", "camera-b").catch((error: Error) => error);
  expect(error).toBeInstanceOf(DOMException);
  expect(f.instances[0]!.pc.closed).toBe(false);
  expect(f.controller.getSnapshot().connection).toBe("connected");
  expect(f.controller.getSnapshot().local.camera.track).toBe(f.captures[0]!.asTrack());
  expect(f.captures[0]!.stops).toBe(0);
});

test("a source mute withdraws its SDK publication and unmute creates a fresh one", async () => {
  const f = fixture();
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  f.captures[0]!.muted = true;
  f.captures[0]!.dispatchEvent(new Event("mute"));
  await f.controller.updateDemand(videoDemand);
  expect(f.instances[0]!.pushes[0]!.closed).toBe(true);
  f.captures[0]!.muted = false;
  f.captures[0]!.dispatchEvent(new Event("unmute"));
  await f.controller.updateDemand(videoDemand);
  expect(f.instances[0]!.pushes).toHaveLength(2);
  expect(f.captures).toHaveLength(1);
});

test("quality changes retain the existing playing subscription", async () => {
  const f = fixture();
  const publication: RemotePublication = {
    id: "pub",
    participantId: "other",
    source: "camera",
    media: { sessionId: "native-session", trackName: "native-camera", location: "remote" },
  };
  await f.controller.setSubscriptions([{ ...publication, quality: "low" }], [publication]);
  const track = new Track();
  f.instances[0]!.pulls[0]!.output.next(track.asTrack());
  await f.controller.setSubscriptions([{ ...publication, quality: "high" }], [publication]);
  expect(f.instances[0]!.pulls).toHaveLength(1);
  expect(f.instances[0]!.pulls[0]!.qualities).toEqual(["l", "h"]);
  expect(f.controller.getSnapshot().remote[0]!.track).toBe(track.asTrack());
  await f.controller.setSubscriptions([], [publication]);
  expect(track.enabled).toBe(false);
  expect(f.controller.getSnapshot().remote).toEqual([]);
});

test("replacing a publication withdraws its old track before accepting new media", async () => {
  const f = fixture();
  const publication: RemotePublication = {
    id: "old",
    participantId: "other",
    source: "camera",
    media: { sessionId: "native-session", trackName: "native-camera", location: "remote" },
  };
  await f.controller.setSubscriptions([publication], [publication]);
  const track = new Track();
  f.instances[0]!.pulls[0]!.output.next(track.asTrack());
  await f.controller.setSubscriptions(
    [publication],
    [
      {
        ...publication,
        id: "new",
        media: { ...publication.media!, trackName: "new-native-camera" },
      },
    ],
  );
  expect(track.enabled).toBe(false);
  expect(f.instances[0]!.pulls[0]!.closed).toBe(true);
  expect(f.instances[0]!.pulls[1]!.metadata?.trackName).toBe("new-native-camera");
});

test("publishing and receiving share one SDK without capture loss on receive errors", async () => {
  const f = fixture();
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  const publication: RemotePublication = {
    id: "pub",
    participantId: "other",
    source: "camera",
    media: { sessionId: "native-session", trackName: "native-camera", location: "remote" },
  };
  await f.controller.setSubscriptions([publication], [publication]);
  expect(f.instances).toHaveLength(1);
  f.instances[0]!.pulls[0]!.output.error(new Error("failed"));
  expect(f.instances[0]!.pc.closed).toBe(false);
  expect(f.captures[0]!.stops).toBe(0);
});

test("explicit reconnect replaces the SDK without reacquiring capture", async () => {
  const f = fixture();
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  f.instances[0]!.pushes[0]!.output.next({ trackName: "pub" });
  await f.controller.reconnect();
  expect(f.instances[0]!.pc.closed).toBe(true);
  expect(f.instances).toHaveLength(2);
  expect(f.instances[1]!.pushes[0]!.tracks).toEqual([f.captures[0]!.asTrack()]);
  expect(f.captures[0]!.stops).toBe(0);
});

test("screen picker is single-flight while the desktop handshake is pending", async () => {
  const f = fixture();
  const handshake = deferred<void>();
  const begin = mock(() => handshake.promise);
  f.environment.beginScreenCapture = begin;
  const first = f.controller.startScreenShare();
  await f.controller.startScreenShare();
  handshake.resolve();
  await first;
  expect(begin).toHaveBeenCalledTimes(1);
  expect(f.devices.getDisplayMedia).toHaveBeenCalledTimes(1);
  expect(f.controller.getSnapshot().local.screen.track).toBe(f.captures[0]!.asTrack());
});

test("screen picker is single-flight while selection is pending", async () => {
  const f = fixture();
  const selected = deferred<MediaStream>();
  f.devices.getDisplayMedia.mockImplementationOnce(() => selected.promise);
  const first = f.controller.startScreenShare();
  await f.controller.startScreenShare();
  const track = new Track();
  selected.resolve(stream(track));
  await first;
  expect(f.devices.getDisplayMedia).toHaveBeenCalledTimes(1);
  expect(track.stops).toBe(0);
});

test("leaving while choosing a screen stops the late stream and never publishes it", async () => {
  const f = fixture();
  const selected = deferred<MediaStream>();
  f.devices.getDisplayMedia.mockImplementationOnce(() => selected.promise);
  const sharing = f.controller.startScreenShare();
  await f.controller.leave();
  const track = new Track();
  selected.resolve(stream(track));
  await sharing;
  expect(track.stops).toBe(1);
  expect(f.controller.getSnapshot().connection).toBe("left");
  expect(f.instances).toHaveLength(0);
});

test("cancelled desktop selection stays quiet; real capture failures remain actionable", async () => {
  const f = fixture();
  f.environment.getScreenCaptureFailure = async () => "cancelled";
  f.devices.getDisplayMedia.mockRejectedValueOnce(new Error("Invalid capture constraints"));
  await f.controller.startScreenShare();
  expect(f.controller.getSnapshot().error).toBeNull();
  f.environment.getScreenCaptureFailure = async () => "permission-denied";
  f.devices.getDisplayMedia.mockRejectedValueOnce(new Error("Invalid capture constraints"));
  const error = await f.controller.startScreenShare().catch((error: Error) => error);
  if (!(error instanceof Error)) throw new Error("Expected capture failure");
  expect(error.message).toContain("Allow screen recording");
});

test("explicit reconnect preserves capture and does not reopen a screen picker", async () => {
  const f = fixture();
  await f.controller.startScreenShare();
  await f.controller.updateDemand({ ...noDemand, screen: true });
  await f.controller.reconnect();
  expect(f.devices.getDisplayMedia).toHaveBeenCalledTimes(1);
  expect(f.captures[0]!.stops).toBe(0);
  expect(f.instances[0]!.pc.closed).toBe(true);
  expect(f.instances[1]!.pushes[0]!.tracks).toEqual([f.captures[0]!.asTrack()]);
});

test("STUN-only configurations never renew credentials or reset healthy media", async () => {
  jest.useFakeTimers();
  const f = fixture(false);
  f.signaling.getIceServers = mock(async () => [{ urls: "stun:stun.cloudflare.com:3478" }]);
  await f.controller.attachSignaling(f.signaling, [{ urls: "stun:stun.cloudflare.com:3478" }]);
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  f.instances[0]!.pushes[0]!.output.next({ trackName: "pub" });
  jest.advanceTimersByTime(24 * 60 * 60_000);
  expect(f.signaling.getIceServers).not.toHaveBeenCalled();
  expect(f.instances[0]!.pc.closed).toBe(false);
});

test("the controller does not replace SDK sessions while the SDK is negotiating", async () => {
  jest.useFakeTimers();
  const f = fixture();
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  jest.advanceTimersByTime(120_000);
  await f.controller.updateDemand(videoDemand);
  expect(f.instances).toHaveLength(1);
  expect(f.instances[0]!.pc.closed).toBe(false);
  expect(f.controller.getSnapshot().connection).toBe("connecting");
  expect(f.captures).toHaveLength(1);
});

test("send policy lowers the high layer during screen sharing without replacing capture", async () => {
  const f = fixture();
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  f.controller.setScreenSharing(true);
  expect(f.instances[0]!.pushes[0]!.encodings.at(-1)).toEqual([
    { rid: "l", maxBitrate: 150_000, maxFramerate: 15, scaleResolutionDownBy: 4, active: true },
    { rid: "h", maxBitrate: 150_000, maxFramerate: 15, scaleResolutionDownBy: 4, active: false },
  ]);
  expect(f.captures).toHaveLength(1);
});
