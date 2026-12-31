import type { MeetingSourceState } from "@substrate/contracts/meetings";

import { MeetingMediaController } from "./controller";
import type {
  MeetingMediaEnvironment,
  MeetingMediaSignaling,
  MeetingTracks,
  ReceiverDemand,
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
interface FakeTransceiver {
  mid: string;
  currentDirection: string | null;
  stopped: boolean;
  stop(): void;
  readonly sender: { readonly track?: unknown };
  readonly receiver: { track?: unknown };
}
/** Stays in the peer until negotiation marks it stopped, as browsers do. */
function fakeTransceiver(mid: string, sender: FakeTransceiver["sender"]): FakeTransceiver {
  return {
    mid,
    currentDirection: null,
    stopped: false,
    stop() {
      this.stopped = true;
    },
    sender,
    receiver: {},
  };
}
const controllers: MeetingMediaController[] = [];
afterEach(async () => {
  await Promise.all(controllers.splice(0).map((controller) => controller.leave()));
  jest.useRealTimers();
});
const noDemand = { microphone: false, camera: false, screen: false };
const videoDemand = { ...noDemand, camera: true };

test("abandoning a preview releases existing and late microphone tracks without creating a peer", async () => {
  const f = fixture(false);
  await f.controller.setIntent("microphone", true);
  const late = new Track("audio");
  const capture = Promise.withResolvers<MediaStream>();
  const started = Promise.withResolvers<void>();
  f.devices.getUserMedia.mockImplementationOnce(() => {
    started.resolve();
    return capture.promise;
  });
  const pending = f.controller.applyDevicePreferences({
    microphoneId: "another-mic",
    cameraId: "",
    noiseSuppression: true,
  });
  await started.promise;
  await f.controller.leave();
  capture.resolve(stream(late));
  await pending;
  expect([...f.captures, late].filter((track) => track.readyState === "live")).toHaveLength(0);
  expect(f.instances).toHaveLength(0);
});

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
  const fallbacks: Track[] = [];
  const environment: MeetingMediaEnvironment = {
    devices,
    createFallback(source) {
      const track = new Track(source === "microphone" ? "audio" : "video");
      fallbacks.push(track);
      return { track: track.asTrack(), dispose: () => track.stop() };
    },
  };
  const instances: {
    headers: Headers;
    ice: RTCIceServer[];
    pc: {
      connectionState: string;
      signalingState: string;
      closed: boolean;
      configuration: RTCConfiguration;
      getSenders(): RTCRtpSender[];
      getTransceivers(): FakeTransceiver[];
    };
    /** Emits a replacement peer, as the SDK does after an ICE failure. */
    renew?: (replacement?: Pick<RTCPeerConnection, "getSenders" | "getStats">) => void;
    /** Changes the peer's connection state and fires its event, as browsers do. */
    setState: (state: string) => void;
    /** Completes a negotiation, as the SDK does when its close is answered. */
    negotiate: () => void;
    pushes: {
      tracks: MediaStreamTrack[];
      encodings: RTCRtpEncodingParameters[][];
      output: Subject<TrackMetadata>;
      closed: boolean;
      transceiver: FakeTransceiver;
    }[];
    pulls: {
      metadata?: TrackMetadata;
      qualities: string[];
      output: Subject<MediaStreamTrack>;
      closed: boolean;
      transceiver: FakeTransceiver;
    }[];
  }[] = [];
  /**
   * asyncSessions: emit the session after a microtask, as the SDK does after its HTTP call.
   * peerState: the state of each new peer; real peers start as "new".
   */
  const options = { missingSessions: 0, asyncSessions: false, peerState: "connected" };
  const signaling: MeetingMediaSignaling = {
    setReceiverDemand: mock(async () => {}),
    discardSession: mock(async () => {}),
    createTracks: mock((ice, headers): MeetingTracks => {
      const peerEvents = new EventTarget();
      const history = new EventTarget();
      const pushes: (typeof instances)[number]["pushes"] = [];
      const pulls: (typeof instances)[number]["pulls"] = [];
      const pc = {
        connectionState: options.peerState,
        signalingState: "stable",
        createOffer: async () => ({ type: "offer" as const, sdp: "" }),
        closed: false,
        // SAFETY: The controller reads and replaces only iceServers in the peer configuration.
        configuration: { iceServers: ice } as RTCConfiguration,
        getConfiguration: () => pc.configuration,
        setConfiguration: (configuration: RTCConfiguration) => {
          pc.configuration = configuration;
        },
        addEventListener: peerEvents.addEventListener.bind(peerEvents),
        removeEventListener: peerEvents.removeEventListener.bind(peerEvents),
        getSenders: (): RTCRtpSender[] => [],
        getReceivers: () => pulls.map((pull) => pull.transceiver.receiver),
        getTransceivers: () =>
          [...pushes, ...pulls].flatMap(({ transceiver }) =>
            transceiver.currentDirection === "stopped" ? [] : [transceiver],
          ),
        getStats: async () => new Map<string, never>(),
      };
      const instance: (typeof instances)[number] = {
        ice,
        headers,
        pc,
        pushes,
        pulls,
        setState: (state) => {
          pc.connectionState = state;
          peerEvents.dispatchEvent(new Event("connectionstatechange"));
        },
        negotiate: () => {
          for (const entry of [...pushes, ...pulls])
            if (entry.closed) entry.transceiver.currentDirection = "stopped";
          peerEvents.dispatchEvent(new Event("signalingstatechange"));
        },
      };
      instances.push(instance);
      const number = instances.length;
      return {
        history,
        session$: new Observable((subscriber) => {
          const peer: Pick<RTCPeerConnection, "getSenders"> = pc;
          const missing = options.missingSessions > 0;
          if (missing) --options.missingSessions;
          const emit = () =>
            // SAFETY: The SDK test seam supplies the peer lifecycle and event methods used by the controller.
            subscriber.next({
              peerConnection: peer as RTCPeerConnection,
              // SAFETY: The SDK emits an undefined session id when sessions/new answers with an error body.
              sessionId: (missing ? undefined : `session-${number}`) as string,
            });
          if (options.asyncSessions) void Promise.resolve().then(emit);
          else emit();
          instance.renew = (replacement) =>
            // SAFETY: The SDK test seam supplies the peer lifecycle and event methods used by the controller.
            subscriber.next({
              peerConnection: (replacement ?? peer) as RTCPeerConnection,
              sessionId: `session-${number}-renewed`,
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
              transceiver: fakeTransceiver(String(instance.pushes.length), {
                get track() {
                  return entry.tracks.at(-1);
                },
              }),
            };
            instance.pushes.push(entry);
            const tracks = track$.subscribe((track) => {
              entry.tracks.push(track);
              history.dispatchEvent(new Event("logentry"));
            });
            const encodings = options?.sendEncodings$?.subscribe((value) =>
              entry.encodings.push(value),
            );
            // The answer negotiates the sending transceiver before the SDK reports the publication.
            const answered = entry.output.subscribe({
              next: () => {
                entry.transceiver.currentDirection = "sendonly";
              },
              error: () => {},
            });
            const output = entry.output.subscribe(subscriber);
            return () => {
              entry.closed = true;
              answered.unsubscribe();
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
              transceiver: fakeTransceiver(`pull-${instance.pulls.length}`, {}),
            };
            instance.pulls.push(entry);
            const metadata = metadata$.subscribe((value) => {
              entry.metadata = value;
            });
            const quality = options?.simulcast?.preferredRid$.subscribe((value) => {
              if (value) entry.qualities.push(value);
            });
            // Applying the SFU's offer negotiates the receiving transceiver before the SDK emits it.
            const received = entry.output.subscribe({
              next: (track) => {
                entry.transceiver.currentDirection = "recvonly";
                entry.transceiver.receiver.track = track;
              },
              error: () => {},
            });
            const output = entry.output.subscribe(subscriber);
            return () => {
              entry.closed = true;
              received.unsubscribe();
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
  return {
    controller,
    devices,
    captures,
    fallbacks,
    environment,
    signaling,
    instances,
    available,
    events,
    options,
  };
}
const remoteCamera: RemotePublication = {
  enabled: true,
  id: "pub",
  participantId: "other",
  source: "camera",
  media: { sessionId: "native-session", trackName: "native-camera", location: "remote" },
};
/** Fires due timers, then waits for the reconcile they scheduled. */
async function elapse(f: ReturnType<typeof fixture>, ms: number) {
  jest.advanceTimersByTime(ms);
  await Promise.resolve();
  await f.controller.updateDemand(videoDemand);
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
  const demand = Promise.withResolvers<void>();
  f.signaling.setReceiverDemand = mock(() => demand.promise);
  const pending = f.controller.setSubscriptions([remoteCamera], [remoteCamera]);
  await Promise.resolve();
  expect(f.instances).toHaveLength(0);
  demand.resolve();
  await pending;
  expect(f.instances[0]!.pulls[0]!.metadata).toEqual(remoteCamera.media);
});

test("a superseded demand acknowledgement cannot start a newly requested pull", async () => {
  const f = fixture();
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  const microphone = { ...remoteCamera, source: "microphone" as const, id: "mic" };
  f.signaling.setReceiverDemand = mock(async () => {})
    .mockImplementationOnce(() => first.promise)
    .mockImplementationOnce(() => second.promise);
  const camera = f.controller.setSubscriptions([remoteCamera], [remoteCamera]);
  await settle();
  const audio = f.controller.setSubscriptions([microphone], [microphone]);
  first.resolve();
  await camera;
  expect(f.instances).toHaveLength(0);
  second.resolve();
  await audio;
  expect(f.instances[0]!.pulls).toHaveLength(1);
});

test("a late demand response from before reconnect cannot cancel the new retry", async () => {
  jest.useFakeTimers();
  const f = fixture();
  const old = Promise.withResolvers<void>();
  f.signaling.setReceiverDemand = mock(async () => {})
    .mockImplementationOnce(() => old.promise)
    .mockRejectedValueOnce(new Error("offline"));
  const pending = f.controller.setSubscriptions([remoteCamera], [remoteCamera]);
  await settle();
  await f.controller.reconnect();
  old.resolve();
  await pending;
  jest.advanceTimersByTime(1_000);
  await settle();
  expect(f.instances[0]?.pulls[0]?.metadata).toEqual(remoteCamera.media);
});

test("a replacement peer gets a full stall window for an unanswered pull", async () => {
  jest.useFakeTimers();
  const f = fixture();
  await f.controller.setSubscriptions([remoteCamera], [remoteCamera]);
  jest.advanceTimersByTime(14_000);
  f.instances[0]!.renew!();
  jest.advanceTimersByTime(2_000);
  expect(f.instances[0]!.pc.closed).toBe(false);
  jest.advanceTimersByTime(13_000);
  expect(f.instances[0]!.pc.closed).toBe(true);
});

test("withdrawing demand replaces content without closing the publication or stopping preview", async () => {
  const f = fixture();
  await publishCamera(f);
  expect(f.controller.getSnapshot().local.camera.published).toBe(true);
  await f.controller.updateDemand(noDemand);
  expect(f.signaling.discardSession).not.toHaveBeenCalled();
  expect(f.instances[0]!.pc.closed).toBe(false);
  expect(f.instances[0]!.pushes[0]!.closed).toBe(false);
  expect(f.instances[0]!.pushes[0]!.tracks.at(-1)).toBe(f.fallbacks[0]!.asTrack());
  expect(f.captures[0]!.stops).toBe(0);
  expect(f.controller.getSnapshot().local.camera.published).toBe(true);
});

function cameraPreferences(cameraId: string) {
  return { cameraId, microphoneId: "", noiseSuppression: true };
}

test("device replacement feeds the existing SDK publication, retaining native MID classification", async () => {
  const f = fixture();
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  await f.controller.applyDevicePreferences(cameraPreferences("camera-b"));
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
  await publishCamera(f);
  f.devices.getUserMedia.mockRejectedValueOnce(new DOMException("Busy", "NotReadableError"));
  const error = await f.controller
    .applyDevicePreferences(cameraPreferences("camera-b"))
    .catch((error: Error) => error);
  expect(error).toBeInstanceOf(DOMException);
  expect(f.instances[0]!.pc.closed).toBe(false);
  expect(f.controller.getSnapshot().connection).toBe("connected");
  expect(f.controller.getSnapshot().local.camera.track).toBe(f.captures[0]!.asTrack());
  expect(f.captures[0]!.stops).toBe(0);
});

for (const source of ["microphone", "camera"] as const)
  test(`an ended ${source} reports failed replacement, turns off intent, and permits retry`, async () => {
    const f = fixture();
    await f.controller.setIntent(source, true);
    await f.controller.updateDemand({ ...noDemand, [source]: true });
    f.instances[0]!.pushes[0]!.output.next({ trackName: "pub" });
    f.devices.getUserMedia.mockRejectedValueOnce(new DOMException("Denied", "NotAllowedError"));
    const track = f.captures[0]!;
    track.stop();
    track.dispatchEvent(new Event("ended"));
    await settle();
    expect(f.controller.getSnapshot().local[source]).toMatchObject({
      intended: false,
      track: null,
    });
    expect(f.controller.getSnapshot().error).toContain("access was denied");
    expect(f.controller.getSnapshot().connection).toBe("connected");
    expect(f.instances[0]!.pushes[0]!.tracks.at(-1)).toBe(f.fallbacks[0]!.asTrack());
    await f.controller.setIntent(source, true);
    expect(f.controller.getSnapshot().local[source]).toMatchObject({
      intended: true,
      track: f.captures[1]!.asTrack(),
    });
    expect(f.controller.getSnapshot().error).toBeNull();
  });

test("an obsolete ended-device rejection cannot disable a later successful acquisition", async () => {
  const f = fixture();
  await f.controller.applyDevicePreferences(cameraPreferences("camera-a"));
  await publishCamera(f);
  const replacement = Promise.withResolvers<MediaStream>();
  f.devices.getUserMedia
    .mockRejectedValueOnce(new DOMException("Gone", "NotFoundError"))
    .mockImplementationOnce(() => replacement.promise);
  f.captures[0]!.stop();
  f.captures[0]!.dispatchEvent(new Event("ended"));
  await settle();
  await f.controller.applyDevicePreferences(cameraPreferences("camera-b"));
  replacement.reject(new DOMException("Denied", "NotAllowedError"));
  await settle();
  expect(f.controller.getSnapshot().local.camera).toMatchObject({
    intended: true,
    track: f.captures[1]!.asTrack(),
  });
  expect(f.controller.getSnapshot().error).toBeNull();
});

test("an ended camera normally replaces capture in the existing publication", async () => {
  const f = fixture();
  await publishCamera(f);
  f.captures[0]!.stop();
  f.captures[0]!.dispatchEvent(new Event("ended"));
  await settle();
  expect(f.controller.getSnapshot().local.camera).toMatchObject({
    intended: true,
    track: f.captures[1]!.asTrack(),
  });
  expect(f.instances[0]!.pushes[0]!.tracks.at(-1)).toBe(f.captures[1]!.asTrack());
  expect(f.controller.getSnapshot().error).toBeNull();
});

test("turning an established camera off releases capture without closing its publication", async () => {
  const f = fixture();
  await publishCamera(f);
  await f.controller.setIntent("camera", false);
  expect(f.captures[0]!.stops).toBe(1);
  expect(f.controller.getSnapshot().local.camera.track).toBeNull();
  expect(f.instances[0]!.pushes[0]!.closed).toBe(false);
  expect(f.instances[0]!.pushes[0]!.transceiver.stopped).toBe(false);
  await f.controller.setIntent("camera", true);
  expect(f.instances[0]!.pushes).toHaveLength(1);
  expect(f.instances[0]!.pushes[0]!.tracks.at(-1)).toBe(f.captures[1]!.asTrack());
  expect(f.signaling.discardSession).not.toHaveBeenCalled();
});

test("a capture mute before metadata retains the pending publication and unmute replaces fallback", async () => {
  const f = fixture();
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  f.captures[0]!.muted = true;
  f.captures[0]!.dispatchEvent(new Event("mute"));
  await f.controller.updateDemand(videoDemand);
  expect(f.instances[0]!.pushes[0]!.closed).toBe(false);
  expect(f.instances[0]!.pushes[0]!.tracks.at(-1)).toBe(f.fallbacks[0]!.asTrack());
  f.captures[0]!.muted = false;
  f.captures[0]!.dispatchEvent(new Event("unmute"));
  await f.controller.updateDemand(videoDemand);
  expect(f.instances[0]!.pushes).toHaveLength(1);
  expect(f.instances[0]!.pushes[0]!.tracks.at(-1)).toBe(f.captures[0]!.asTrack());
  expect(f.captures).toHaveLength(1);
});

test.each([8, 32])("reconciles %i ordered pulls with linear subscription reads", async (size) => {
  const f = fixture();
  let reads = 0;
  const publications = Array.from({ length: size }, (_, i) => ({
    ...remoteCamera,
    get id() {
      reads++;
      return `pub-${i}`;
    },
    participantId: `guest-${i}`,
    media: { ...remoteCamera.media!, trackName: `camera-${i}` },
  }));
  const demand: ReceiverDemand[] = publications.map(({ participantId }) => ({
    get participantId() {
      reads++;
      return participantId;
    },
    source: "camera",
  }));
  await f.controller.setSubscriptions(demand, publications);
  const peer = f.instances[0]!.pc;
  const transceivers = jest.spyOn(peer, "getTransceivers");
  await f.controller.setSubscriptions(demand, publications);
  expect(f.instances[0]!.pulls.map((pull) => pull.metadata)).toEqual(
    publications.map((p) => p.media),
  );
  expect(reads).toBeLessThanOrEqual(size * 12);
  expect(transceivers).not.toHaveBeenCalled();
});

test("speaking samples match live microphones without rescanning receiver tracks", async () => {
  const f = fixture();
  const microphones = Array.from({ length: 16 }, (_, i) => ({
    ...remoteCamera,
    id: `mic-${i}`,
    participantId: `guest-${i}`,
    source: "microphone" as const,
    media: { ...remoteCamera.media!, trackName: `audio-${i}` },
  }));
  await f.controller.setSubscriptions(microphones, microphones);
  let reads = 0;
  const tracks = f.instances[0]!.pulls.map((pull) => {
    const track = new Track("audio").asTrack();
    pull.output.next(track);
    Object.defineProperties(pull.transceiver.receiver, {
      track: {
        get() {
          reads++;
          return track;
        },
      },
      getStats: { value: async () => new Map<string, never>() },
    });
    return track.id;
  });
  const samples = await f.controller.sampleSpeakingSources();
  expect(samples.map((s) => s.trackId)).toEqual(tracks);
  expect(reads).toBeLessThanOrEqual(tracks.length * 2);
});

test("quality changes retain the existing playing subscription", async () => {
  const f = fixture();
  await f.controller.setSubscriptions([{ ...remoteCamera, quality: "low" }], [remoteCamera]);
  const track = new Track();
  f.instances[0]!.pulls[0]!.output.next(track.asTrack());
  await f.controller.setSubscriptions([{ ...remoteCamera, quality: "high" }], [remoteCamera]);
  expect(f.instances[0]!.pulls).toHaveLength(1);
  expect(f.instances[0]!.pulls[0]!.qualities).toEqual(["l", "h"]);
  expect(f.controller.getSnapshot().remote[0]!.track).toBe(track.asTrack());
  await f.controller.setSubscriptions([], [remoteCamera]);
  expect(track.enabled).toBe(false);
  expect(f.controller.getSnapshot().remote).toEqual([]);
});

test("a republished source closes its old pull and keeps the old frame until the new track arrives", async () => {
  const f = fixture();
  const publication = { ...remoteCamera, id: "old" };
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
  expect(f.instances[0]!.pulls[0]!.closed).toBe(true);
  expect(f.instances[0]!.pulls[1]!.metadata?.trackName).toBe("new-native-camera");
  expect(f.controller.getSnapshot().remote).toEqual([
    { publication, track: track.asTrack(), stale: true },
  ]);
  const replacement = new Track();
  f.instances[0]!.pulls[1]!.output.next(replacement.asTrack());
  expect(f.controller.getSnapshot().remote.map((entry) => entry.track)).toEqual([
    replacement.asTrack(),
  ]);
  expect(track.enabled).toBe(false);
});

test("publishing and receiving share one SDK without capture loss on receive errors", async () => {
  const f = fixture();
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  await f.controller.setSubscriptions([remoteCamera], [remoteCamera]);
  expect(f.instances).toHaveLength(1);
  f.instances[0]!.pulls[0]!.output.error(new Error("failed"));
  expect(f.instances[0]!.pc.closed).toBe(false);
  expect(f.captures[0]!.stops).toBe(0);
});

test("explicit reconnect replaces the SDK without reacquiring capture", async () => {
  const f = fixture();
  await publishCamera(f);
  await f.controller.reconnect();
  expect(f.instances[0]!.pc.closed).toBe(true);
  expect(f.instances).toHaveLength(2);
  expect(f.instances[1]!.pushes[0]!.tracks).toEqual([f.captures[0]!.asTrack()]);
  expect(f.captures[0]!.stops).toBe(0);
});

test("screen picker is single-flight while the desktop handshake is pending", async () => {
  const f = fixture();
  const handshake = Promise.withResolvers<boolean>();
  const begin = mock(() => handshake.promise);
  f.environment.beginScreenCapture = begin;
  const first = f.controller.startScreenShare();
  await f.controller.startScreenShare();
  handshake.resolve(true);
  await first;
  expect(begin).toHaveBeenCalledTimes(1);
  expect(f.devices.getDisplayMedia).toHaveBeenCalledTimes(1);
  expect(f.controller.getSnapshot().local.screen.track).toBe(f.captures[0]!.asTrack());
});

test("screen picker is single-flight while selection is pending", async () => {
  const f = fixture();
  const selected = Promise.withResolvers<MediaStream>();
  f.devices.getDisplayMedia.mockImplementationOnce(() => selected.promise);
  const first = f.controller.startScreenShare();
  await f.controller.startScreenShare();
  const track = new Track();
  selected.resolve(stream(track));
  await first;
  expect(f.devices.getDisplayMedia).toHaveBeenCalledTimes(1);
  expect(track.stops).toBe(0);
});

test("a busy desktop picker shows an actionable error and allows a later retry", async () => {
  const f = fixture();
  const begin = mock(async () => false);
  f.environment.beginScreenCapture = begin;
  const error = await f.controller.startScreenShare().catch((error: Error) => error);
  if (!(error instanceof Error)) throw new Error("Expected busy failure");
  expect(error.message).toContain("Finish or cancel it");
  expect(f.devices.getDisplayMedia).not.toHaveBeenCalled();
  begin.mockImplementation(async () => true);
  await f.controller.startScreenShare();
  expect(f.controller.getSnapshot().local.screen.track).toBe(f.captures[0]!.asTrack());
});

test("leaving while choosing a screen stops the late stream and never publishes it", async () => {
  const f = fixture();
  const selected = Promise.withResolvers<MediaStream>();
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
  await elapse(f, 14_000);
  expect(f.instances).toHaveLength(1);
  expect(f.instances[0]!.pc.closed).toBe(false);
  expect(f.captures).toHaveLength(1);
});

test("a stalled publication replaces the server session and keeps local capture", async () => {
  jest.useFakeTimers();
  const f = fixture();
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  await elapse(f, 15_000);
  expect(f.signaling.discardSession).toHaveBeenCalledWith("session-1");
  expect(f.instances[0]!.pc.closed).toBe(true);
  expect(f.controller.getSnapshot()).toMatchObject({ connection: "reconnecting", error: null });
  await elapse(f, 1_000);
  expect(f.instances).toHaveLength(2);
  expect(f.instances[1]!.pushes[0]!.tracks).toEqual([f.captures[0]!.asTrack()]);
  expect(f.captures[0]!.stops).toBe(0);
  f.instances[1]!.pushes[0]!.output.next({ trackName: "pub" });
  expect(f.controller.getSnapshot()).toMatchObject({ connection: "connected", error: null });
});

test("a reception stalled while nothing else is ready replaces the connection", async () => {
  jest.useFakeTimers();
  const f = fixture();
  await f.controller.setSubscriptions([remoteCamera], [remoteCamera]);
  jest.advanceTimersByTime(16_000);
  await f.controller.setSubscriptions([remoteCamera], [remoteCamera]);
  expect(f.instances).toHaveLength(2);
  expect(f.instances[1]!.pulls[0]!.metadata).toEqual(remoteCamera.media);
});

test("a session without an id is replaced instead of used", async () => {
  jest.useFakeTimers();
  const f = fixture();
  f.options.missingSessions = 1;
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  await elapse(f, 0);
  expect(f.instances[0]!.pc.closed).toBe(true);
  expect(f.controller.getSnapshot().connection).toBe("reconnecting");
  await elapse(f, 1_000);
  expect(f.instances).toHaveLength(2);
  expect(f.instances[1]!.pushes[0]!.tracks).toEqual([f.captures[0]!.asTrack()]);
  expect(f.signaling.discardSession).not.toHaveBeenCalledWith(undefined);
});

test("automatic recovery backs off, gives up, and manual reconnect starts again", async () => {
  jest.useFakeTimers();
  const f = fixture();
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  for (let attempt = 0; attempt < 6; ++attempt) await elapse(f, 60_000);
  expect(f.instances).toHaveLength(4);
  expect(f.controller.getSnapshot().connection).toBe("error");
  expect(f.captures[0]!.stops).toBe(0);
  await f.controller.reconnect();
  expect(f.instances).toHaveLength(5);
  await elapse(f, 16_000);
  expect(f.instances).toHaveLength(6);
});

for (const healthy of [true, false])
  test(`recovery backoff ${healthy ? "resets after" : "survives less than"} 30 s of flowing media`, async () => {
    jest.useFakeTimers();
    const f = fixture();
    await f.controller.setIntent("camera", true);
    await f.controller.updateDemand(videoDemand);
    await elapse(f, 16_000);
    await elapse(f, 17_000);
    expect(f.instances).toHaveLength(3);
    f.instances[2]!.pushes[0]!.output.next({ trackName: "pub" });
    expect(f.controller.getSnapshot().connection).toBe("connected");
    await elapse(f, healthy ? 30_000 : 29_000);
    f.instances[2]!.renew!();
    await elapse(f, 15_000);
    await elapse(f, 1_000);
    expect(f.instances).toHaveLength(healthy ? 4 : 3);
  });

const remoteScreen: RemotePublication = {
  enabled: true,
  id: "screen-pub",
  participantId: "other",
  source: "screen",
  media: { sessionId: "native-session", trackName: "native-screen", location: "remote" },
};
function openPulls(f: ReturnType<typeof fixture>, publication: RemotePublication) {
  return f.instances
    .at(-1)!
    .pulls.filter(
      (pull) => !pull.closed && pull.metadata?.trackName === publication.media!.trackName,
    );
}
function deliver(f: ReturnType<typeof fixture>, publication: RemotePublication) {
  for (const pull of openPulls(f, publication)) pull.output.next(new Track().asTrack());
}
async function publishCamera(f: ReturnType<typeof fixture>) {
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  f.instances.at(-1)!.pushes.at(-1)!.output.next({ trackName: "pub" });
}

/** Leaves remoteScreen marked bad while remoteCamera delivers. */
async function badScreenCall(f: ReturnType<typeof fixture>) {
  await f.controller.setSubscriptions([remoteCamera, remoteScreen], [remoteCamera, remoteScreen]);
  deliver(f, remoteCamera);
  for (let step = 0; step < 10; ++step) {
    await elapse(f, 16_000);
    deliver(f, remoteCamera);
  }
}

test("one remote publication that never delivers replaces the connection at most once", async () => {
  jest.useFakeTimers();
  const f = fixture();
  const states = new Set<string>();
  f.controller.subscribe(() => states.add(f.controller.getSnapshot().connection));
  await badScreenCall(f);
  expect(f.instances).toHaveLength(2);
  expect(states.has("error")).toBe(false);
  expect(f.controller.getSnapshot()).toMatchObject({
    connection: "connected",
    receptionErrors: [remoteScreen.id],
  });
  expect(openPulls(f, remoteScreen)).toHaveLength(0);
  const pulls = f.instances[1]!.pulls.length;
  for (let step = 0; step < 10; step++) {
    await elapse(f, 60_000);
    await f.controller.setSubscriptions([remoteCamera, remoteScreen], [remoteCamera, remoteScreen]);
  }
  expect(f.instances[1]!.pulls).toHaveLength(pulls);
});

test("a receive-only call on a broken connection gives up instead of showing connected", async () => {
  jest.useFakeTimers();
  const f = fixture();
  f.options.asyncSessions = true;
  f.options.peerState = "connecting";
  const states = new Set<string>();
  f.controller.subscribe(() => states.add(f.controller.getSnapshot().connection));
  await f.controller.setSubscriptions([remoteCamera], [remoteCamera]);
  for (let step = 0; step < 8; ++step) await elapse(f, 60_000);
  expect(f.instances).toHaveLength(4);
  expect(f.controller.getSnapshot().connection).toBe("error");
  expect(states.has("connected")).toBe(false);
});

test("a terminal publication left alone closes the idle peer instead of retrying forever", async () => {
  jest.useFakeTimers();
  const f = fixture();
  await badScreenCall(f);
  await f.controller.setSubscriptions([remoteScreen], [remoteScreen]);
  await elapse(f, 14_000);
  expect(f.instances).toHaveLength(2);
  await elapse(f, 2_000);
  expect(f.instances).toHaveLength(2);
  expect(f.instances[1]!.pc.closed).toBe(true);
});

test("a bad mark is forgotten when the publication changes", async () => {
  jest.useFakeTimers();
  const f = fixture();
  await badScreenCall(f);
  const republished = {
    ...remoteScreen,
    id: "screen-pub-2",
    media: { ...remoteScreen.media!, trackName: "native-screen-2" },
  };
  await f.controller.setSubscriptions([remoteCamera, republished], [remoteCamera, republished]);
  const pulls = f.instances[1]!.pulls.length;
  await elapse(f, 16_000);
  expect(f.instances).toHaveLength(2);
  expect(f.instances[1]!.pulls.length).toBe(pulls + 1);
});

test("a hung pull recovers by retrying that reception on the same connection", async () => {
  jest.useFakeTimers();
  const f = fixture();
  await publishCamera(f);
  await f.controller.setSubscriptions([remoteCamera], [remoteCamera]);
  await elapse(f, 16_000);
  expect(f.instances[0]!.pulls).toHaveLength(2);
  expect(f.instances[0]!.pulls[0]!.closed).toBe(true);
  deliver(f, remoteCamera);
  expect(f.instances).toHaveLength(1);
  expect(f.controller.getSnapshot()).toMatchObject({ connection: "connected", error: null });
});

test("a reception that stalls again after its retry replaces a retired session", async () => {
  jest.useFakeTimers();
  const f = fixture();
  await publishCamera(f);
  await f.controller.setSubscriptions([remoteCamera], [remoteCamera]);
  deliver(f, remoteCamera);
  await f.controller.setSubscriptions([remoteCamera, remoteScreen], [remoteCamera, remoteScreen]);
  await elapse(f, 16_000);
  expect(f.instances).toHaveLength(1);
  await elapse(f, 16_000);
  expect(f.instances).toHaveLength(2);
  f.instances[1]!.pushes[0]!.output.next({ trackName: "pub" });
  deliver(f, remoteCamera);
  deliver(f, remoteScreen);
  expect(f.controller.getSnapshot()).toMatchObject({ connection: "connected", error: null });
  await elapse(f, 60_000);
  expect(f.instances).toHaveLength(2);
});

test("a slot that became unready later gets its own full stall time", async () => {
  jest.useFakeTimers();
  const f = fixture();
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  await elapse(f, 10_000);
  await f.controller.setSubscriptions([remoteCamera], [remoteCamera]);
  await elapse(f, 2_000);
  f.instances[0]!.pushes[0]!.output.next({ trackName: "pub" });
  await elapse(f, 12_000);
  expect(f.instances).toHaveLength(1);
  expect(f.instances[0]!.pulls).toHaveLength(1);
  await elapse(f, 2_000);
  expect(f.instances).toHaveLength(1);
  expect(f.instances[0]!.pulls).toHaveLength(2);
});

const staleIce = [{ urls: "turn:turn.cloudflare.com:3478", username: "old", credential: "old" }];
const freshIce = [{ urls: "turn:turn.cloudflare.com:3478", username: "new", credential: "new" }];
async function settle() {
  for (let tick = 0; tick < 10; ++tick) await Promise.resolve();
}
async function renewedCall() {
  jest.useFakeTimers();
  const f = fixture(false);
  f.signaling.getIceServers = mock(async () => freshIce);
  await f.controller.attachSignaling(f.signaling, staleIce);
  await publishCamera(f);
  jest.advanceTimersByTime(11 * 60 * 60_000);
  await settle();
  return f;
}

test("reconnect retires the old watchdog but keeps TURN renewal until leave", async () => {
  jest.useFakeTimers();
  const f = fixture(false);
  f.signaling.getIceServers = mock(async () => freshIce);
  await f.controller.attachSignaling(f.signaling, staleIce);
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  await f.controller.reconnect();
  f.instances[1]!.pushes[0]!.output.next({ trackName: "replacement" });
  await settle();
  expect(jest.getTimerCount()).toBe(1);

  jest.advanceTimersByTime(11 * 60 * 60_000);
  await settle();
  expect(f.instances[1]!.pc.configuration.iceServers).toEqual(freshIce);
  await f.controller.leave();
  expect(jest.getTimerCount()).toBe(0);
});

test("credential renewal keeps a healthy connection and serves fresh credentials next", async () => {
  const f = await renewedCall();
  expect(f.signaling.getIceServers).toHaveBeenCalledTimes(1);
  expect(f.instances).toHaveLength(1);
  expect(f.instances[0]!.pc.closed).toBe(false);
  expect(f.instances[0]!.pc.configuration.iceServers).toEqual(freshIce);
  expect(f.controller.getSnapshot().connection).toBe("connected");
  await f.controller.reconnect();
  expect(f.instances[1]!.ice).toEqual(freshIce);
});

test("an SDK peer rebuilt with renewed-away credentials is replaced with fresh ones", async () => {
  const f = await renewedCall();
  f.instances[0]!.renew!();
  await settle();
  await elapse(f, 0);
  expect(f.signaling.discardSession).toHaveBeenCalledWith("session-1-renewed");
  expect(f.instances).toHaveLength(2);
  expect(f.instances[1]!.ice).toEqual(freshIce);
  expect(f.instances[1]!.pushes[0]!.tracks).toEqual([f.captures[0]!.asTrack()]);
  expect(f.captures[0]!.stops).toBe(0);
});

test("TURN credentials returned after leaving cannot update the closed peer or start another connection", async () => {
  jest.useFakeTimers();
  const f = fixture(false);
  const credentials = Promise.withResolvers<RTCIceServer[]>();
  const renew = mock(() => credentials.promise);
  f.signaling.getIceServers = renew;
  await f.controller.attachSignaling(f.signaling, staleIce);
  await publishCamera(f);
  jest.advanceTimersByTime(11 * 60 * 60_000);
  await settle();
  expect(renew).toHaveBeenCalledTimes(1);
  await f.controller.leave();
  credentials.resolve(freshIce);
  await settle();
  expect(f.instances).toHaveLength(1);
  expect(f.instances[0]!.pc.configuration.iceServers).toEqual(staleIce);
  expect(f.controller.getSnapshot().connection).toBe("left");
  jest.advanceTimersByTime(11 * 60 * 60_000);
  await settle();
  expect(renew).toHaveBeenCalledTimes(1);
});

test("withdrawing demand while disconnected retains the publication across connection recovery", async () => {
  const f = fixture();
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  f.instances[0]!.pushes[0]!.output.next({ trackName: "pub" });
  f.instances[0]!.setState("disconnected");
  await f.controller.updateDemand(noDemand);
  expect(f.controller.getSnapshot().local.camera.published).toBe(true);
  expect(f.instances[0]!.pushes[0]!.closed).toBe(false);
  f.instances[0]!.setState("connected");
  expect(f.instances[0]!.pushes[0]!.closed).toBe(false);
  expect(f.instances[0]!.pushes[0]!.tracks.at(-1)).toBe(f.fallbacks[0]!.asTrack());
  expect(f.signaling.discardSession).not.toHaveBeenCalled();
  expect(f.instances[0]!.pc.closed).toBe(false);
  expect(f.captures[0]!.stops).toBe(0);
});

test("removing a reception while disconnected hides it at once and closes it once connected", async () => {
  const f = fixture();
  await f.controller.setSubscriptions([remoteCamera], [remoteCamera]);
  f.instances[0]!.pulls[0]!.output.next(new Track().asTrack());
  f.instances[0]!.setState("disconnected");
  await f.controller.setSubscriptions([], [remoteCamera]);
  expect(f.controller.getSnapshot().remote).toEqual([]);
  expect(f.instances[0]!.pulls[0]!.closed).toBe(false);
  f.instances[0]!.setState("connected");
  expect(f.instances[0]!.pulls[0]!.closed).toBe(true);
  expect(f.signaling.discardSession).not.toHaveBeenCalled();
});

test("a deferred close waits for an unfinished negotiation", async () => {
  const f = fixture();
  await f.controller.setSubscriptions([remoteCamera], [remoteCamera]);
  deliver(f, remoteCamera);
  const instance = f.instances[0]!;
  instance.pc.signalingState = "have-local-offer";
  await f.controller.setSubscriptions([], [remoteCamera]);
  expect(instance.pulls[0]!.closed).toBe(false);
  instance.pc.signalingState = "stable";
  instance.negotiate();
  expect(instance.pulls[0]!.closed).toBe(true);
});

test("a reception wanted again before its deferred close reuses the live pull", async () => {
  const f = fixture();
  await f.controller.setSubscriptions([remoteCamera], [remoteCamera]);
  const track = new Track();
  f.instances[0]!.pulls[0]!.output.next(track.asTrack());
  f.instances[0]!.setState("disconnected");
  await f.controller.setSubscriptions([], [remoteCamera]);
  await f.controller.setSubscriptions([remoteCamera], [remoteCamera]);
  f.instances[0]!.setState("connected");
  await f.controller.setSubscriptions([remoteCamera], [remoteCamera]);
  expect(f.instances[0]!.pulls).toHaveLength(1);
  expect(f.instances[0]!.pulls[0]!.closed).toBe(false);
  expect(f.controller.getSnapshot().remote).toEqual([
    { publication: remoteCamera, track: track.asTrack() },
  ]);
  expect(track.enabled).toBe(true);
});

test("a peer the SDK replaced drops deferred closes instead of re-pushing them", async () => {
  const f = fixture();
  await f.controller.setSubscriptions([remoteCamera], [remoteCamera]);
  deliver(f, remoteCamera);
  f.instances[0]!.setState("disconnected");
  await f.controller.setSubscriptions([], []);
  f.instances[0]!.renew!();
  expect(f.instances[0]!.pulls[0]!.closed).toBe(true);
  expect(f.instances).toHaveLength(1);
  expect(f.signaling.discardSession).not.toHaveBeenCalled();
});

// The SDK adds a sending transceiver at push time but builds the offer later, so an earlier
// unanswered push would offer the later source without naming it, and the server rejects that.
test("a source authorized while another publication is unanswered waits for that answer", async () => {
  const f = fixture();
  await f.controller.setIntent("microphone", true);
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand({ ...noDemand, microphone: true });
  await f.controller.updateDemand({ ...noDemand, microphone: true, camera: true });
  const pushes = f.instances[0]!.pushes;
  expect(pushes.map((push) => push.tracks.at(-1)?.kind)).toEqual(["audio"]);
  pushes[0]!.output.next({ trackName: "microphone" });
  await f.controller.updateDemand({ ...noDemand, microphone: true, camera: true });
  expect(pushes.map((push) => push.tracks.at(-1)?.kind)).toEqual(["audio", "video"]);
  expect(f.signaling.discardSession).not.toHaveBeenCalled();
});

test("a source started while another loses demand keeps the earlier publication alive", async () => {
  const f = fixture();
  await f.controller.setIntent("microphone", true);
  await f.controller.updateDemand({ ...noDemand, microphone: true });
  f.instances[0]!.pushes[0]!.output.next({ trackName: "microphone" });
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand({ ...noDemand, camera: true });
  const instance = f.instances[0]!;
  expect(instance.pushes.map((push) => push.closed)).toEqual([false, false]);
  expect(instance.pushes.map((push) => push.tracks.at(-1)?.kind)).toEqual(["audio", "video"]);
});

test("a source authorized while a removed reception is closing waits for that close", async () => {
  const f = fixture();
  await f.controller.setSubscriptions([remoteCamera], [remoteCamera]);
  deliver(f, remoteCamera);
  await f.controller.setSubscriptions([], [remoteCamera]);
  const instance = f.instances[0]!;
  expect(instance.pulls[0]!.transceiver.stopped).toBe(true);
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  expect(instance.pushes).toHaveLength(0);
  instance.negotiate();
  await f.controller.updateDemand(videoDemand);
  expect(instance.pushes).toHaveLength(1);
});

test("simultaneous demand loss preserves both senders with zero-content sources", async () => {
  const f = fixture();
  const both = { ...noDemand, microphone: true, camera: true };
  await f.controller.setIntent("microphone", true);
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(both);
  for (const push of f.instances[0]!.pushes) push.output.next({ trackName: "pub" });
  await f.controller.updateDemand(noDemand);
  expect(
    f.instances[0]!.pushes.map((push) => ({
      closed: push.closed,
      stopped: push.transceiver.stopped,
    })),
  ).toEqual([
    { closed: false, stopped: false },
    { closed: false, stopped: false },
  ]);
  expect(f.captures.map((track) => track.stops)).toEqual([0, 0]);
  expect(f.instances[0]!.pushes.map((push) => push.tracks.at(-1))).toEqual(
    f.fallbacks.map((track) => track.asTrack()),
  );
});

test("a close that is never negotiated replaces the session instead of holding the source back", async () => {
  jest.useFakeTimers();
  const f = fixture();
  await f.controller.setSubscriptions([remoteCamera], [remoteCamera]);
  deliver(f, remoteCamera);
  await f.controller.setSubscriptions([], []);
  await elapse(f, 15_000);
  expect(f.signaling.discardSession).toHaveBeenCalledWith("session-1");
  await elapse(f, 1_000);
  expect(f.instances[0]!.pc.closed).toBe(true);
});

// A sending transceiver added while the SDK applies an SFU offer for a pull gets header
// extension ids that collide with that offer, and the browser then rejects every later offer.
test("a source authorized while a reception awaits its track waits for the track", async () => {
  const f = fixture();
  await f.controller.setSubscriptions([remoteCamera], [remoteCamera]);
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  const instance = f.instances[0]!;
  expect(instance.pushes).toHaveLength(0);
  deliver(f, remoteCamera);
  await f.controller.updateDemand(videoDemand);
  expect(instance.pushes.map((push) => push.tracks)).toEqual([[f.captures[0]!.asTrack()]]);
});

test("a reception that already stalled does not hold back publishing", async () => {
  jest.useFakeTimers();
  const f = fixture();
  await publishCamera(f);
  await f.controller.setSubscriptions([remoteCamera], [remoteCamera]);
  await elapse(f, 16_000);
  expect(openPulls(f, remoteCamera)).toHaveLength(1);
  await f.controller.setIntent("microphone", true);
  await f.controller.updateDemand({ ...videoDemand, microphone: true });
  expect(f.instances[0]!.pushes.map((push) => push.tracks.at(-1)?.kind)).toEqual([
    "video",
    "audio",
  ]);
});

test("sources authorized together are pushed together", async () => {
  const f = fixture();
  await f.controller.setIntent("microphone", true);
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand({ ...noDemand, microphone: true, camera: true });
  expect(f.instances[0]!.pushes.map((push) => push.tracks.at(-1)?.kind)).toEqual([
    "audio",
    "video",
  ]);
});

test("unchanged receiver quality is not re-sent", async () => {
  const f = fixture();
  await f.controller.setSubscriptions([{ ...remoteCamera, quality: "low" }], [remoteCamera]);
  await f.controller.setSubscriptions([{ ...remoteCamera, quality: "low" }], [remoteCamera]);
  await f.controller.setSubscriptions([{ ...remoteCamera, quality: "low" }], [remoteCamera]);
  expect(f.instances[0]!.pulls[0]!.qualities).toEqual(["l"]);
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

test("unchanged effective camera profiles spend zero encoding updates across 360 snapshots", async () => {
  const f = fixture();
  await publishCamera(f);
  f.controller.setParticipantCount(4);
  const push = f.instances[0]!.pushes[0]!;
  const updates = push.encodings.length;
  for (let snapshot = 0; snapshot < 360; snapshot++) {
    f.controller.setParticipantCount(snapshot % 2 ? 3 : 4);
    f.controller.setScreenSharing(false);
  }
  expect(push.encodings).toHaveLength(updates);
  expect(push.encodings.at(-1)?.[1]).toMatchObject({
    maxBitrate: 550_000,
    active: true,
  });
  f.controller.setParticipantCount(6);
  expect(push.encodings).toHaveLength(updates + 1);
  expect(push.encodings.at(-1)?.[1]).toMatchObject({ maxBitrate: 300_000 });
  f.controller.setScreenSharing(true);
  expect(push.encodings).toHaveLength(updates + 2);
  expect(push.encodings.at(-1)?.[1]).toMatchObject({ active: false });
  expect(f.captures).toHaveLength(1);
});

test("an idle audio sample reads the connection's stats once for both directions", async () => {
  const f = fixture();
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  await f.controller.setIntent("microphone", true);
  const microphone = { ...remoteCamera, id: "remote-mic", source: "microphone" as const };
  await f.controller.setSubscriptions([microphone], [microphone]);
  const received = new Track("audio");
  f.instances[0]!.pulls[0]!.output.next(received.asTrack());
  const pc = f.instances[0]!.pc;
  const stats = [
    {
      id: "mic",
      trackIdentifier: f.controller.getSnapshot().local.microphone.track!.id,
      type: "media-source",
      kind: "audio",
      totalAudioEnergy: 1,
      totalSamplesDuration: 2,
    },
    {
      id: "in",
      type: "inbound-rtp",
      trackIdentifier: received.id,
      kind: "audio",
      totalAudioEnergy: 3,
      totalSamplesDuration: 4,
    },
    { id: "cam", type: "media-source", kind: "video" },
  ];
  const getStats = mock(async () => new Map(stats.map((stat) => [stat.id, stat])));
  Object.assign(pc, { getStats });
  expect(await f.controller.sampleAudioEnergy()).toEqual([
    { id: "send:mic", energy: 1, duration: 2 },
    { id: "receive:in", energy: 3, duration: 4 },
  ]);
  expect(getStats).toHaveBeenCalledTimes(1);
});

test("concurrent media consumers share one in-flight stats collection", async () => {
  const f = fixture();
  await publishCamera(f);
  const report = Promise.withResolvers<RTCStatsReport>();
  const getStats = mock(() => report.promise);
  Object.assign(f.instances[0]!.pc, { getStats });
  const first = f.controller.sampleAudioEnergy();
  const second = f.controller.sampleAudioEnergy();
  report.resolve(new Map<string, never>());
  expect(await Promise.all([first, second])).toEqual([[], []]);
  expect(f.controller.getSnapshot()).toMatchObject({ metrics: { tracks: [] } });
  expect(getStats).toHaveBeenCalledTimes(1);
});

test("a hung stats read cannot block sampling or overwrite metrics on a replacement session", async () => {
  const f = fixture();
  await publishCamera(f);
  const old = Promise.withResolvers<RTCStatsReport>();
  const current = Promise.withResolvers<RTCStatsReport>();
  const getStats = mock(() => current.promise).mockImplementationOnce(() => old.promise);
  Object.assign(f.instances[0]!.pc, { getStats });
  const first = f.controller.sampleAudioEnergy();
  f.instances[0]!.renew!();
  const second = f.controller.sampleAudioEnergy();
  expect(getStats).toHaveBeenCalledTimes(2);
  old.resolve(new Map<string, never>());
  await first;
  expect(f.controller.getSnapshot().metrics).toBeUndefined();
  const concurrent = f.controller.sampleAudioEnergy();
  current.resolve(new Map<string, never>());
  await Promise.all([second, concurrent]);
  expect(getStats).toHaveBeenCalledTimes(2);
  expect(f.controller.getSnapshot().metrics).toMatchObject({ tracks: [] });
});

test("peer replacement releases a serial stats consumer before the obsolete read settles", async () => {
  const f = fixture();
  await publishCamera(f);
  const old = Promise.withResolvers<RTCStatsReport>();
  const getStats = mock(async () => new Map<string, never>());
  const pc = f.instances[0]!.pc;
  const replacement = { ...pc, getStats };
  Object.assign(pc, { getStats: () => old.promise });
  let sampled = false;
  const consumer = (async () => {
    await f.controller.sampleAudioEnergy();
    await f.controller.sampleAudioEnergy();
    sampled = true;
  })();
  f.instances[0]!.renew!(replacement);
  await settle();
  expect(sampled).toBe(true);
  expect(getStats).toHaveBeenCalledTimes(1);
  old.resolve(new Map<string, never>());
  await consumer;
});

for (const action of ["reconnect", "leave"] as const)
  test(`${action} releases consumers waiting on a stalled stats read`, async () => {
    const f = fixture();
    await publishCamera(f);
    const old = Promise.withResolvers<RTCStatsReport>();
    Object.assign(f.instances[0]!.pc, { getStats: () => old.promise });
    let result: Awaited<ReturnType<MeetingMediaController["sampleAudioEnergy"]>> | undefined;
    const pending = f.controller.sampleAudioEnergy().then((samples) => {
      result = samples;
    });
    await f.controller[action]();
    await settle();
    expect(result).toEqual([]);
    expect(f.controller.getSnapshot().metrics).toBeUndefined();
    old.resolve(new Map<string, never>());
    await pending;
  });

for (const action of ["reconnect", "leave"] as const)
  test(`stats returned after ${action} cannot restore old metrics or audio energy`, async () => {
    const f = fixture();
    await f.controller.setIntent("microphone", true);
    await f.controller.updateDemand({ ...noDemand, microphone: true });
    f.instances[0]!.pushes[0]!.output.next({ trackName: "microphone" });
    const report = Promise.withResolvers<RTCStatsReport>();
    Object.assign(f.instances[0]!.pc, { getStats: () => report.promise });
    const pending = f.controller.sampleAudioEnergy();
    const trackId = f.controller.getSnapshot().local.microphone.track!.id;
    await f.controller[action]();
    report.resolve(
      new Map([
        [
          "microphone",
          {
            id: "microphone",
            type: "media-source",
            kind: "audio",
            trackIdentifier: trackId,
            totalAudioEnergy: 1,
            totalSamplesDuration: 2,
          },
        ],
      ]),
    );
    expect(await pending).toEqual([]);
    expect(f.controller.getSnapshot().metrics).toBeUndefined();
    expect(f.controller.getSnapshot().connection).toBe(action === "leave" ? "left" : "connected");
  });

test("sustained packet loss warns without treating one bad interval as an outage", async () => {
  const f = fixture();
  const microphone = { ...remoteCamera, source: "microphone" as const };
  await f.controller.setSubscriptions([microphone], [microphone]);
  const track = new Track("audio");
  f.instances[0]!.pulls[0]!.output.next(track.asTrack());
  let interval = 0;
  Object.assign(f.instances[0]!.pc, {
    getStats: async () =>
      new Map([
        [
          "audio",
          {
            id: "audio",
            timestamp: ++interval * 5_000,
            type: "inbound-rtp",
            kind: "audio",
            trackIdentifier: track.id,
            bytesReceived: interval * 10_000,
            packetsReceived: interval * 90,
            packetsLost: interval * 10,
          },
        ],
      ]),
  });
  await f.controller.sampleAudioEnergy();
  await f.controller.sampleAudioEnergy();
  expect(f.controller.getSnapshot()).not.toMatchObject({ metrics: { quality: "bad" } });
  await f.controller.sampleAudioEnergy();
  await f.controller.sampleAudioEnergy();
  expect(f.controller.getSnapshot()).toMatchObject({
    connection: "connected",
    metrics: { quality: "bad", inboundBitrate: 16_000 },
  });
  expect(f.instances).toHaveLength(1);
});

test("audio that stops arriving on a connected peer retries only that reception", async () => {
  jest.useFakeTimers();
  const f = fixture();
  await publishCamera(f);
  const microphone = { ...remoteCamera, source: "microphone" as const };
  await f.controller.setSubscriptions([microphone], [microphone]);
  const track = new Track("audio");
  f.instances[0]!.pulls[0]!.output.next(track.asTrack());
  Object.assign(f.instances[0]!.pc, {
    getStats: async () =>
      new Map([
        [
          "audio",
          {
            id: "audio",
            type: "inbound-rtp",
            timestamp: Date.now(),
            kind: "audio",
            trackIdentifier: track.id,
            bytesReceived: 1_000,
          },
        ],
      ]),
  });
  await f.controller.sampleAudioEnergy();
  for (let sample = 0; sample < 6; sample++) {
    await elapse(f, 5_000);
    await f.controller.sampleAudioEnergy();
  }
  await f.controller.setSubscriptions([microphone], [microphone]);
  expect(f.instances).toHaveLength(1);
  expect(f.instances[0]!.pulls).toHaveLength(2);
  expect(f.instances[0]!.pulls[0]!.closed).toBe(true);
});

test("a remote track still on its way does not turn a connected transport into connecting", async () => {
  const f = fixture();
  await publishCamera(f);
  await f.controller.setSubscriptions([remoteCamera], [remoteCamera]);
  expect(f.controller.getSnapshot().connection).toBe("connected");
});

test("a peer the SDK replaced reports reconnecting, records why, and connects again", async () => {
  const f = fixture();
  await publishCamera(f);
  const instance = f.instances[0]!;
  instance.pc.connectionState = "new";
  instance.renew!();
  expect(f.controller.getSnapshot()).toMatchObject({ connection: "reconnecting", error: null });
  expect(f.controller.getRecoveryEvents().map((event) => event.reason)).toEqual(["sdk-replaced"]);
  instance.setState("connected");
  expect(f.controller.getSnapshot().connection).toBe("connected");
});

test("operations after the first wait for a connected transport and start their stall time then", async () => {
  jest.useFakeTimers();
  const f = fixture();
  f.options.peerState = "new";
  await f.controller.setIntent("microphone", true);
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand({ ...noDemand, microphone: true, camera: true });
  const instance = f.instances[0]!;
  expect(instance.pushes).toHaveLength(2);
  for (const push of instance.pushes) push.output.next({ trackName: crypto.randomUUID() });
  await f.controller.setSubscriptions([remoteCamera], [remoteCamera]);
  expect(instance.pulls).toHaveLength(0);
  jest.advanceTimersByTime(10_000);
  instance.setState("connected");
  await f.controller.setSubscriptions([remoteCamera], [remoteCamera]);
  expect(instance.pulls).toHaveLength(1);
  await elapse(f, 14_000);
  expect(instance.pulls).toHaveLength(1);
  expect(f.instances).toHaveLength(1);
});

test("a transport that never connects is replaced after the stall time", async () => {
  jest.useFakeTimers();
  const f = fixture();
  f.options.peerState = "new";
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  f.instances[0]!.pushes[0]!.output.next({ trackName: "pub" });
  await elapse(f, 14_000);
  expect(f.signaling.discardSession).not.toHaveBeenCalled();
  await elapse(f, 1_000);
  expect(f.signaling.discardSession).toHaveBeenCalledWith("session-1");
  expect(f.controller.getRecoveryEvents().map((event) => event.reason)).toEqual(["connect-stall"]);
});

test("an established publication survives a capture mute shorter than the grace period", async () => {
  jest.useFakeTimers();
  const f = fixture();
  await publishCamera(f);
  const capture = f.captures[0]!;
  capture.muted = true;
  capture.dispatchEvent(new Event("mute"));
  await elapse(f, 19_000);
  expect(f.instances[0]!.pushes[0]!.closed).toBe(false);
  expect(f.instances[0]!.pushes[0]!.tracks.at(-1)).toBe(capture.asTrack());
  expect(f.fallbacks).toHaveLength(0);
  capture.muted = false;
  capture.dispatchEvent(new Event("unmute"));
  await elapse(f, 5_000);
  expect(f.instances[0]!.pushes).toHaveLength(1);
  expect(f.instances[0]!.pushes[0]!.closed).toBe(false);
  expect(f.controller.getSnapshot().local.camera.published).toBe(true);
});

test("a capture still muted after the grace period selects fallback without closing its publication", async () => {
  jest.useFakeTimers();
  const f = fixture();
  await publishCamera(f);
  const capture = f.captures[0]!;
  capture.muted = true;
  capture.dispatchEvent(new Event("mute"));
  await elapse(f, 19_000);
  expect(f.instances[0]!.pushes[0]!.tracks.at(-1)).toBe(capture.asTrack());
  expect(f.fallbacks).toHaveLength(0);
  await elapse(f, 1_000);
  expect(f.instances[0]!.pushes[0]!.closed).toBe(false);
  expect(f.instances[0]!.pushes[0]!.tracks.at(-1)).toBe(f.fallbacks[0]!.asTrack());
  expect(f.controller.getSnapshot().local.camera.published).toBe(true);
});

test("reconnecting during capture grace cannot publish the muted capture until it unmutes", async () => {
  jest.useFakeTimers();
  const f = fixture();
  await publishCamera(f);
  const capture = f.captures[0]!;
  capture.muted = true;
  capture.dispatchEvent(new Event("mute"));
  await f.controller.reconnect();
  await elapse(f, 20_000);
  expect(f.instances).toHaveLength(1);
  expect(f.instances[0]!.pc.closed).toBe(true);
  expect(f.controller.getSnapshot().local.camera).toMatchObject({
    intended: true,
    track: capture.asTrack(),
    published: false,
  });
  capture.muted = false;
  capture.dispatchEvent(new Event("unmute"));
  await f.controller.updateDemand(videoDemand);
  expect(f.instances).toHaveLength(2);
  expect(f.instances[1]!.pushes[0]!.tracks).toEqual([capture.asTrack()]);
  expect(f.captures).toHaveLength(1);
});

test("a camera capture that ends is replaced on the same publication", async () => {
  const f = fixture();
  await publishCamera(f);
  const first = f.captures[0]!;
  first.readyState = "ended";
  first.dispatchEvent(new Event("ended"));
  await settle();
  await f.controller.updateDemand(videoDemand);
  const push = f.instances[0]!.pushes[0]!;
  expect(f.instances[0]!.pushes).toHaveLength(1);
  expect(push.closed).toBe(false);
  expect(push.tracks).toEqual(f.captures.map((track) => track.asTrack()));
  expect(f.captures).toHaveLength(2);
});

test("a peer the SDK replaced keeps remote media as stale until the new pull delivers", async () => {
  const f = fixture();
  await f.controller.setSubscriptions([remoteCamera], [remoteCamera]);
  const old = new Track();
  f.instances[0]!.pulls[0]!.output.next(old.asTrack());
  f.instances[0]!.renew!();
  expect(f.controller.getSnapshot().remote).toEqual([
    { publication: remoteCamera, track: old.asTrack(), stale: true },
  ]);
  const fresh = new Track();
  f.instances[0]!.pulls[0]!.output.next(fresh.asTrack());
  expect(f.controller.getSnapshot().remote).toEqual([
    { publication: remoteCamera, track: fresh.asTrack() },
  ]);
});

test("stale remote media expires 10 s after its replacement was due", async () => {
  jest.useFakeTimers();
  const f = fixture();
  await f.controller.setSubscriptions([remoteCamera], [remoteCamera]);
  const old = new Track();
  f.instances[0]!.pulls[0]!.output.next(old.asTrack());
  f.instances[0]!.renew!();
  jest.advanceTimersByTime(9_999);
  expect(f.controller.getSnapshot().remote).toHaveLength(1);
  jest.advanceTimersByTime(1);
  expect(f.controller.getSnapshot().remote).toEqual([]);
  expect(old.enabled).toBe(false);
});

test("stale remote media goes at once when its participant stops publishing", async () => {
  const f = fixture();
  await f.controller.setSubscriptions([remoteCamera], [remoteCamera]);
  f.instances[0]!.pulls[0]!.output.next(new Track().asTrack());
  f.instances[0]!.renew!();
  await f.controller.setSubscriptions([remoteCamera], []);
  expect(f.controller.getSnapshot().remote).toEqual([]);
});

test("offline demand retries back off to 15 seconds and stop on leave", async () => {
  jest.useFakeTimers();
  const f = fixture();
  const writes = mock(async () => {
    throw new Error("offline");
  });
  f.signaling.setReceiverDemand = writes;
  await f.controller.setSubscriptions([remoteCamera], [remoteCamera]);
  let attempts = 1;
  for (const delay of [1000, 2000, 4000, 8000, 15000, 15000]) {
    jest.advanceTimersByTime(delay - 1);
    await settle();
    expect(writes).toHaveBeenCalledTimes(attempts);
    jest.advanceTimersByTime(1);
    await settle();
    expect(writes).toHaveBeenCalledTimes(++attempts);
  }
  expect(f.instances).toHaveLength(0);
  await f.controller.leave();
  expect(writes).toHaveBeenLastCalledWith([], [], {
    microphone: false,
    camera: false,
    screen: false,
  });
  const afterLeave = writes.mock.calls.length;
  jest.advanceTimersByTime(60_000);
  await settle();
  expect(writes).toHaveBeenCalledTimes(afterLeave);
});

test("a failed demand write keeps media connected and is retried", async () => {
  jest.useFakeTimers();
  const f = fixture();
  await publishCamera(f);
  await f.controller.updateDemand(videoDemand);
  const writes = mock(async (_demand: ReceiverDemand[], _sending: string[]) => {});
  writes.mockRejectedValueOnce(new Error("offline"));
  f.signaling.setReceiverDemand = writes;
  await f.controller.setSubscriptions([remoteCamera], [remoteCamera]);
  expect(f.controller.getSnapshot()).toMatchObject({ connection: "connected", error: null });
  expect(f.instances[0]!.pulls).toHaveLength(0);
  await elapse(f, 1_000);
  expect(writes).toHaveBeenCalledTimes(2);
  expect(f.instances[0]!.pulls).toHaveLength(1);
});

test("a publication that starts sending is reported at once with its track name", async () => {
  const f = fixture();
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  const writes = mock(
    async (_demand: ReceiverDemand[], _sending: string[], _sources: MeetingSourceState) => {},
  );
  f.signaling.setReceiverDemand = writes;
  f.instances[0]!.pushes[0]!.output.next({ trackName: "camera-track" });
  await f.controller.updateDemand(videoDemand);
  expect(writes.mock.calls).toEqual([
    [[], ["camera-track"], { microphone: false, camera: true, screen: false }],
  ]);
});

test("muting before initial sending metadata replaces the stopped capture and keeps the pending push", async () => {
  const f = fixture();
  await f.controller.setIntent("microphone", true);
  await f.controller.updateDemand({ ...noDemand, microphone: true });
  await f.controller.setIntent("microphone", false);
  const push = f.instances[0]!.pushes[0]!;
  expect(push.closed).toBe(false);
  expect(push.tracks.at(-1)).toBe(f.fallbacks[0]!.asTrack());
  expect(f.captures[0]!.readyState).toBe("ended");
  push.output.next({ trackName: "muted-microphone" });
  await f.controller.heartbeat();
  expect(f.signaling.setReceiverDemand).toHaveBeenLastCalledWith([], ["muted-microphone"], {
    microphone: false,
    camera: false,
    screen: false,
  });
});

test("leaving releases fallback resources and initially muted sources allocate nothing", async () => {
  const f = fixture();
  await f.controller.updateDemand(videoDemand);
  expect(f.instances).toHaveLength(0);
  expect(f.fallbacks).toHaveLength(0);
  await publishCamera(f);
  await f.controller.setIntent("camera", false);
  expect(f.fallbacks[0]!.readyState).toBe("live");
  await f.controller.leave();
  expect(f.fallbacks[0]!.stops).toBe(1);
  expect(f.captures[0]!.stops).toBe(1);
});

test("a screen-first publication releases capture on stop and reuses its sender on restart", async () => {
  const f = fixture();
  await f.controller.startScreenShare();
  await f.controller.updateDemand({ ...noDemand, screen: true });
  const push = f.instances[0]!.pushes[0]!;
  push.output.next({ trackName: "screen" });
  await f.controller.stopScreenShare();
  expect(f.captures[0]!.readyState).toBe("ended");
  expect(push.closed).toBe(false);
  expect(push.tracks.at(-1)).toBe(f.fallbacks[0]!.asTrack());
  expect(f.controller.getSnapshot().local.screen.track).toBeNull();
  await f.controller.startScreenShare();
  expect(f.instances).toHaveLength(1);
  expect(f.instances[0]!.pushes).toHaveLength(1);
  expect(push.tracks.at(-1)).toBe(f.captures[1]!.asTrack());
  expect(JSON.parse(f.instances[0]!.headers.get("x-substrate-media-sources")!)).toEqual({
    "0": "screen",
  });
});

test("a tagged reception stays subscribed but hidden when its demand is withdrawn", async () => {
  const f = fixture();
  await f.controller.setSubscriptions([remoteCamera], [remoteCamera]);
  const track = new Track();
  f.instances[0]!.pulls[0]!.output.next(track.asTrack());
  Object.assign(f.instances[0]!.pc, {
    localDescription: { sdp: "v=0\r\na=group:BUNDLE pull-0\r\n" },
  });
  await f.controller.setSubscriptions([], []);
  expect(f.controller.getSnapshot().remote).toEqual([]);
  expect(track.enabled).toBe(false);
  expect(f.instances[0]!.pulls[0]!.closed).toBe(false);
  expect(f.instances[0]!.pulls[0]!.transceiver.stopped).toBe(false);
  f.instances[0]!.negotiate();
  expect(f.instances[0]!.pulls[0]!.closed).toBe(false);
  await f.controller.leave();
  expect(f.instances[0]!.pulls[0]!.closed).toBe(true);
});

test("remote source status silences playback and idle energy without removing its subscription", async () => {
  const f = fixture();
  const microphone = { ...remoteCamera, source: "microphone" as const };
  await f.controller.setSubscriptions([microphone], [microphone]);
  const track = new Track("audio");
  f.instances[0]!.pulls[0]!.output.next(track.asTrack());
  Object.assign(f.instances[0]!.pc, {
    getStats: async () =>
      new Map([
        [
          "audio",
          {
            id: "audio",
            type: "inbound-rtp",
            kind: "audio",
            trackIdentifier: track.id,
            totalAudioEnergy: 1,
            totalSamplesDuration: 2,
          },
        ],
      ]),
  });
  expect(await f.controller.sampleAudioEnergy()).toEqual([
    { id: "receive:audio", energy: 1, duration: 2 },
  ]);
  await f.controller.setSubscriptions([microphone], [{ ...microphone, enabled: false }]);
  expect(track.enabled).toBe(false);
  expect(await f.controller.sampleAudioEnergy()).toEqual([]);
  expect(f.instances[0]!.pulls[0]!.closed).toBe(false);
  await f.controller.setSubscriptions([microphone], [microphone]);
  expect(track.enabled).toBe(true);
  expect(f.instances[0]!.pulls).toHaveLength(1);
});

test("a peer the SDK replaced reports no sending tracks until its re-pushes send", async () => {
  const f = fixture();
  await publishCamera(f);
  const writes = mock(async (_demand: ReceiverDemand[], _sending: string[]) => {});
  f.signaling.setReceiverDemand = writes;
  f.instances[0]!.renew!();
  await f.controller.updateDemand(videoDemand);
  expect(writes.mock.calls.map(([, sending]) => sending)).toEqual([[]]);
  f.instances[0]!.pushes[0]!.output.next({ trackName: "camera-track-2" });
  await f.controller.updateDemand(videoDemand);
  expect(writes.mock.calls.map(([, sending]) => sending)).toEqual([[], ["camera-track-2"]]);
});

test("a failed sending report is retried", async () => {
  jest.useFakeTimers();
  const f = fixture();
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  const writes = mock(async (_demand: ReceiverDemand[], _sending: string[]) => {});
  writes.mockRejectedValueOnce(new Error("offline"));
  f.signaling.setReceiverDemand = writes;
  f.instances[0]!.pushes[0]!.output.next({ trackName: "camera-track" });
  await f.controller.updateDemand(videoDemand);
  await elapse(f, 1_000);
  expect(writes.mock.calls.map(([, sending]) => sending)).toEqual([
    ["camera-track"],
    ["camera-track"],
  ]);
});

test("sampleSpeakingSources reads only active unmuted microphone senders and receivers, never pc.getStats or video", async () => {
  const f = fixture();
  await f.controller.setIntent("camera", true);
  await f.controller.setIntent("microphone", true);
  await f.controller.updateDemand({ microphone: true, camera: true, screen: false });
  const remoteMic = { ...remoteCamera, id: "remote-mic", source: "microphone" as const };
  await f.controller.setSubscriptions([remoteCamera, remoteMic], [remoteCamera, remoteMic]);
  const receivedCamera = new Track("video");
  const receivedMic = new Track("audio");
  f.instances[0]!.pulls[0]!.output.next(receivedCamera.asTrack());
  f.instances[0]!.pulls[1]!.output.next(receivedMic.asTrack());

  const localMicTrack = f.controller.getSnapshot().local.microphone.track!;
  const localCamTrack = f.controller.getSnapshot().local.camera.track!;
  const pcGetStats = mock(async () => new Map<string, never>());
  const localCamStats = mock(async () => new Map<string, never>());
  const remoteCamStats = mock(async () => new Map<string, never>());
  const localMicStats = mock(
    async () =>
      new Map([
        [
          "src-mic",
          {
            id: "src-mic",
            type: "media-source",
            kind: "audio",
            trackIdentifier: localMicTrack.id,
            totalAudioEnergy: 0.4,
            totalSamplesDuration: 2,
          },
        ],
      ]),
  );
  const remoteMicStats = mock(
    async () =>
      new Map([
        [
          "in-mic",
          {
            id: "in-mic",
            type: "inbound-rtp",
            kind: "audio",
            trackIdentifier: receivedMic.id,
            totalAudioEnergy: 0.8,
            totalSamplesDuration: 4,
          },
        ],
      ]),
  );

  for (const push of f.instances[0]!.pushes) {
    if (push.transceiver.sender.track === localMicTrack)
      Object.assign(push.transceiver.sender, { getStats: localMicStats });
    if (push.transceiver.sender.track === localCamTrack)
      Object.assign(push.transceiver.sender, { getStats: localCamStats });
  }
  Object.assign(f.instances[0]!.pc, {
    getStats: pcGetStats,
    getReceivers: () => [
      { track: receivedCamera.asTrack(), getStats: remoteCamStats },
      { track: receivedMic.asTrack(), getStats: remoteMicStats },
    ],
  });

  expect(await f.controller.sampleSpeakingSources()).toEqual([
    {
      direction: "send",
      participantId: undefined,
      trackId: localMicTrack.id,
      energy: 0.4,
      duration: 2,
    },
    {
      direction: "receive",
      participantId: remoteMic.participantId,
      trackId: receivedMic.id,
      energy: 0.8,
      duration: 4,
    },
  ]);
  expect(pcGetStats).toHaveBeenCalledTimes(0);
  expect(localCamStats).toHaveBeenCalledTimes(0);
  expect(remoteCamStats).toHaveBeenCalledTimes(0);
  expect(localMicStats).toHaveBeenCalledTimes(1);
  expect(remoteMicStats).toHaveBeenCalledTimes(1);

  // Muting local and remote microphones drops speaking stats calls to 0.
  await f.controller.setIntent("microphone", false);
  await f.controller.setSubscriptions([remoteMic], [{ ...remoteMic, enabled: false }]);
  expect(await f.controller.sampleSpeakingSources()).toEqual([]);
  expect(localMicStats).toHaveBeenCalledTimes(1);
  expect(remoteMicStats).toHaveBeenCalledTimes(1);
});
