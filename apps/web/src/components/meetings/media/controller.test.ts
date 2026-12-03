import { MeetingMediaController } from "./controller";
import { PublicationChangedError } from "./publication-changed";
import type {
  MediaExchange,
  MeetingMediaEnvironment,
  MeetingMediaSignaling,
  RemotePublication,
} from "./types";
import { mediaScreenConstraints, mediaVideoConstraints } from "@/lib/device-preferences/media";
import { afterEach, expect, jest, mock, test } from "bun:test";

function browserTrack(track: Partial<MediaStreamTrack>) {
  // SAFETY: The controller only uses lifecycle fields and events implemented by Track.
  return track as MediaStreamTrack;
}

class Track extends EventTarget {
  readyState: MediaStreamTrackState = "live";
  enabled = true;
  muted = false;
  contentHint = "";
  stops = 0;
  deviceId?: string;
  constructor(readonly kind = "video") {
    super();
  }
  stop() {
    ++this.stops;
    this.readyState = "ended";
  }
  asTrack() {
    return browserTrack(this);
  }
  getSettings() {
    return { deviceId: this.deviceId };
  }
}

function stream(track: Track) {
  // SAFETY: Capture handling only reads getTracks from the returned stream.
  return { getTracks: () => [track.asTrack()] } as MediaStream;
}

interface FakeSender {
  track: MediaStreamTrack | null;
  replaceTrack: (next: MediaStreamTrack | null) => Promise<void>;
  getParameters: () => RTCRtpSendParameters;
  setParameters: (parameters: RTCRtpSendParameters) => Promise<void>;
}

class Peer extends EventTarget {
  connectionState = "new";
  iceConnectionState = "new";
  iceGatheringState = "complete";
  localDescription: RTCSessionDescriptionInit | null = null;
  transceivers: {
    mid: string | null;
    sender: FakeSender;
    receiver: { track: MediaStreamTrack };
    stop: () => void;
  }[] = [];
  closed = false;
  getStats = async () =>
    new Map<
      string,
      {
        id: string;
        type: string;
        kind?: string;
        totalAudioEnergy?: number;
        totalSamplesDuration?: number;
      }
    >();
  get track() {
    return this.transceivers[0]?.sender.track;
  }
  addTransceiver(track: MediaStreamTrack, init?: RTCRtpTransceiverInit) {
    let parameters: RTCRtpSendParameters = {
      encodings: init?.sendEncodings ?? [],
      transactionId: "",
      codecs: [],
      headerExtensions: [],
      rtcp: {},
    };
    const sender: FakeSender = {
      track,
      replaceTrack: async (next) => {
        sender.track = next;
      },
      getParameters: () => structuredClone(parameters),
      setParameters: mock(async (next) => {
        parameters = next;
      }),
    };
    const transceiver: Peer["transceivers"][number] = {
      mid: null,
      sender,
      receiver: { track: new Track().asTrack() },
      stop: () => {},
    };
    this.transceivers.push(transceiver);
    return transceiver;
  }
  getSenders() {
    return this.transceivers.map((transceiver) => transceiver.sender);
  }
  getTransceivers() {
    return this.transceivers;
  }
  createOffer() {
    return Promise.resolve({ type: "offer", sdp: "local-offer" });
  }
  createAnswer() {
    return Promise.resolve({ type: "answer", sdp: "local-answer" });
  }
  setLocalDescription(description: RTCSessionDescriptionInit) {
    if (this.closed) return Promise.reject(new Error("closed"));
    this.localDescription = description;
    if (description.type === "offer") {
      for (const [index, transceiver] of this.transceivers.entries())
        transceiver.mid ??= String(index);
    }
    return Promise.resolve();
  }
  setRemoteDescription(description: RTCSessionDescriptionInit) {
    if (this.closed) return Promise.reject(new Error("closed"));
    if (description.type === "answer") this.connected();
    else if (description.type === "offer") {
      for (const mid of (description.sdp?.split(":")[1] ?? "0").split(",")) {
        const transceiver = this.addTransceiver(new Track().asTrack());
        transceiver.mid = mid;
        this.dispatchEvent(
          Object.assign(new Event("track"), {
            track: transceiver.receiver.track,
            transceiver,
          }),
        );
      }
    }
    return Promise.resolve();
  }
  connected() {
    this.connectionState = "connected";
    this.dispatchEvent(new Event("connectionstatechange"));
  }
  fail() {
    this.iceConnectionState = "failed";
    this.dispatchEvent(new Event("iceconnectionstatechange"));
  }
  close() {
    this.closed = true;
    this.connectionState = "closed";
    this.dispatchEvent(new Event("connectionstatechange"));
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const controllers: MeetingMediaController[] = [];
const lowEncoding = {
  rid: "l",
  active: true,
  maxBitrate: 150_000,
  maxFramerate: 15,
  scaleResolutionDownBy: 4,
};
afterEach(async () => {
  await Promise.all(controllers.splice(0).map((controller) => controller.leave()));
  jest.useRealTimers();
});

function device(kind: MediaDeviceKind, deviceId: string): MediaDeviceInfo {
  return { kind, deviceId, groupId: "", label: deviceId, toJSON: () => ({ kind, deviceId }) };
}

function fixture(joined = true) {
  const tracks: Track[] = [];
  const peers: Peer[] = [];
  const iceConfigurations: (RTCIceServer[] | undefined)[] = [];
  const deviceEvents = new EventTarget();
  const availableDevices = [
    device("audioinput", "microphone"),
    device("videoinput", "selected-camera"),
    device("videoinput", "new"),
  ];
  let sessionCount = 0;
  let remoteMid = 0;
  const signaling: MeetingMediaSignaling = {
    setQuality: mock(async () => {}),
    createSession: mock(async () => ({ sessionId: `session-${++sessionCount}` })),
    addTracks: mock<MeetingMediaSignaling["addTracks"]>(async (_id, request) => {
      const tracks = request.tracks.map((track) => {
        const mid = track.location === "local" ? track.mid : String(remoteMid++);
        return { mid, id: `${_id}:${mid}` };
      });
      return {
        sessionDescription: {
          type: request.sessionDescription ? "answer" : "offer",
          sdp: `sfu:${tracks.map((track) => track.mid).join(",")}`,
        },
        tracks,
        requiresImmediateRenegotiation: !request.sessionDescription,
      };
    }),
    renegotiate: mock(async () => {
      peers.at(-1)!.connected();
      return {};
    }),
    closeTracks: mock(async (): ReturnType<MeetingMediaSignaling["closeTracks"]> => ({
      status: "closed",
      canReopen: true,
      retryAfterMs: 0,
    })),
    discardSession: mock(async () => {}),
    setReceiverDemand: mock(async () => ({ closedPublications: [] })),
  };
  const devices = {
    getUserMedia: mock(async (constraints: MediaStreamConstraints) => {
      const track = new Track(constraints.audio ? "audio" : "video");
      tracks.push(track);
      return stream(track);
    }),
    getDisplayMedia: mock(async () => {
      const track = new Track();
      tracks.push(track);
      return stream(track);
    }),
    enumerateDevices: mock(async () => [...availableDevices]),
    addEventListener: deviceEvents.addEventListener.bind(deviceEvents),
    removeEventListener: deviceEvents.removeEventListener.bind(deviceEvents),
  };
  const environment: MeetingMediaEnvironment = {
    devices,
    createPeerConnection: (iceServers) => {
      iceConfigurations.push(iceServers);
      const peer = new Peer();
      peers.push(peer);
      const lifecycle: Pick<RTCPeerConnection, "close"> = peer;
      // SAFETY: Peer implements the SDP, state, sender and event methods used by the controller.
      return lifecycle as RTCPeerConnection;
    },
  };
  const controller = new MeetingMediaController(joined ? signaling : undefined, environment);
  controllers.push(controller);
  return {
    controller,
    devices,
    signaling,
    tracks,
    peers,
    environment,
    iceConfigurations,
    deviceEvents,
    availableDevices,
  };
}

const videoDemand = { microphone: false, camera: true, screen: false };
const noDemand = { microphone: false, camera: false, screen: false };

test("camera quality changes switch the existing subscription without renewing demand", async () => {
  const f = fixture();
  const publication: RemotePublication = { id: "camera", participantId: "other", source: "camera" };
  await f.controller.setSubscriptions([{ ...publication, quality: "low" }], [publication]);
  expect(f.signaling.addTracks).toHaveBeenCalledWith("session-1", {
    tracks: [{ location: "remote", trackId: "camera", quality: "low" }],
  });
  expect(f.signaling.setReceiverDemand).toHaveBeenCalledWith([
    { id: "camera", participantId: "other", source: "camera" },
  ]);
  const track = f.controller.getSnapshot().remote[0]!.track;
  await f.controller.setSubscriptions([{ ...publication, quality: "high" }], [publication]);
  await f.controller.setSubscriptions([{ ...publication, quality: "high" }], [publication]);
  expect(f.signaling.setQuality).toHaveBeenCalledTimes(1);
  expect(f.signaling.setQuality).toHaveBeenCalledWith("session-1", [{ mid: "0", quality: "high" }]);
  expect(f.signaling.addTracks).toHaveBeenCalledTimes(1);
  expect(f.signaling.closeTracks).not.toHaveBeenCalled();
  expect(f.signaling.setReceiverDemand).toHaveBeenCalledTimes(1);
  expect(f.controller.getSnapshot().remote[0]!.track).toBe(track);
  expect(track.enabled).toBe(true);
});

test("a failed quality switch keeps playback and retries with backoff", async () => {
  jest.useFakeTimers();
  const f = fixture();
  const publication: RemotePublication = { id: "camera", participantId: "other", source: "camera" };
  await f.controller.setSubscriptions([{ ...publication, quality: "low" }], [publication]);
  const track = f.controller.getSnapshot().remote[0]!.track;
  const setQuality = mock(async () => {
    throw new Error("update_track_error");
  });
  f.signaling.setQuality = setQuality;
  await f.controller.setSubscriptions([{ ...publication, quality: "high" }], [publication]);
  expect(f.controller.getSnapshot().remote[0]!.track).toBe(track);
  expect(track.enabled).toBe(true);
  expect(f.peers[0]!.closed).toBe(false);
  expect(f.signaling.discardSession).not.toHaveBeenCalled();
  expect(f.signaling.closeTracks).not.toHaveBeenCalled();
  expect(f.signaling.addTracks).toHaveBeenCalledTimes(1);
  expect(f.signaling.setReceiverDemand).toHaveBeenCalledTimes(1);
  jest.advanceTimersByTime(500);
  expect(setQuality).toHaveBeenCalledTimes(1);
  f.signaling.setQuality = mock(async () => {});
  jest.advanceTimersByTime(500);
  await f.controller.setSubscriptions([{ ...publication, quality: "high" }], [publication]);
  expect(f.signaling.setQuality).toHaveBeenCalledWith("session-1", [{ mid: "0", quality: "high" }]);
  expect(f.controller.getSnapshot().remote[0]!.track).toBe(track);
});

test("audio energy samples include incoming RTP and outgoing sources, not video or missing counters", async () => {
  const f = fixture();
  await f.controller.setIntent("microphone", true);
  await f.controller.updateDemand({ ...noDemand, microphone: true });
  const publication: RemotePublication = {
    id: "remote",
    participantId: "other",
    source: "microphone",
  };
  await f.controller.setSubscriptions([publication], [publication]);
  for (const [index, type] of ["media-source", "inbound-rtp"].entries())
    f.peers[index]!.getStats = async () =>
      new Map([
        [
          "audio",
          { id: "same-id", type, kind: "audio", totalAudioEnergy: 2, totalSamplesDuration: 5 },
        ],
        [
          "video",
          { id: "video", type, kind: "video", totalAudioEnergy: 3, totalSamplesDuration: 5 },
        ],
        ["missing", { id: "missing", type, kind: "audio" }],
        [
          "wrong-type",
          {
            id: "wrong-type",
            type: "outbound-rtp",
            kind: "audio",
            totalAudioEnergy: 3,
            totalSamplesDuration: 5,
          },
        ],
      ]);
  expect(await f.controller.sampleAudioEnergy()).toEqual([
    { id: "receive:same-id", energy: 2, duration: 5 },
    { id: "send:same-id", energy: 2, duration: 5 },
  ]);
});

test("audio energy sampling tolerates absent peers, absent stats, rejected stats, and leave", async () => {
  const f = fixture();
  expect(await f.controller.sampleAudioEnergy()).toEqual([]);
  await f.controller.setIntent("microphone", true);
  await f.controller.updateDemand({ ...noDemand, microphone: true });
  f.peers[0]!.getStats = async () => {
    throw new Error("Stats unavailable");
  };
  expect(await f.controller.sampleAudioEnergy()).toEqual([]);
  Object.defineProperty(f.peers[0]!, "getStats", { value: undefined });
  expect(await f.controller.sampleAudioEnergy()).toEqual([]);
  await f.controller.leave();
  expect(await f.controller.sampleAudioEnergy()).toEqual([]);
});

test("solo camera preview captures locally without allocating a media transport", async () => {
  const f = fixture();
  await f.controller.setIntent("camera", true);
  expect(f.controller.getSnapshot().local.camera).toEqual({
    intended: true,
    track: f.tracks[0]!.asTrack(),
    published: false,
  });
  expect(f.peers).toHaveLength(0);
  expect(f.signaling.createSession).not.toHaveBeenCalled();
  expect(f.signaling.addTracks).not.toHaveBeenCalled();
});

test("prejoin preview needs no signaling and join uses server ICE configuration without recapture", async () => {
  const f = fixture(false);
  await f.controller.setIntent("camera", true);
  expect(f.signaling.setReceiverDemand).not.toHaveBeenCalled();
  const servers = [{ urls: "turn:relay.example.test", username: "user", credential: "credential" }];
  await f.controller.attachSignaling(f.signaling, servers);
  await f.controller.updateDemand(videoDemand);
  expect(f.iceConfigurations).toEqual([servers]);
  expect(f.devices.getUserMedia).toHaveBeenCalledTimes(1);
  expect(f.peers[0]!.track).toBe(f.tracks[0]!.asTrack());
});

test("per-source demand publishes camera only, and withdrawal stops upload but keeps preview", async () => {
  const f = fixture();
  await f.controller.setIntent("camera", true);
  await f.controller.setIntent("microphone", true);
  await f.controller.updateDemand(videoDemand);
  expect(f.peers).toHaveLength(1);
  expect(f.peers[0]!.track).toBe(f.tracks[0]!.asTrack());
  expect(f.controller.getSnapshot().local.camera.published).toBe(true);
  expect(f.controller.getSnapshot().local.microphone.published).toBe(false);
  const withdrawn = f.controller.updateDemand(noDemand);
  expect(f.peers[0]!.track).toBeNull();
  await withdrawn;
  expect(f.signaling.closeTracks).toHaveBeenCalledWith("session-1", {
    tracks: [{ mid: "0" }],
    force: true,
  });
  expect(f.tracks[0]!.stops).toBe(0);
  expect(f.peers[0]!.closed).toBe(false);
  expect(f.controller.getSnapshot().local.camera.intended).toBe(true);
});

test("camera off and device replacement release capture; selection uses the chosen device", async () => {
  const f = fixture();
  await f.controller.setIntent("camera", true);
  await f.controller.setDevice("camera", "selected-camera");
  expect(f.tracks[0]!.stops).toBe(1);
  expect(f.devices.getUserMedia).toHaveBeenLastCalledWith({
    audio: false,
    video: mediaVideoConstraints("selected-camera"),
  });
  await f.controller.setIntent("camera", false);
  expect(f.tracks[1]!.stops).toBe(1);
  expect(f.controller.getSnapshot().local.camera.track).toBeNull();
});

test("a permission response after leave is stopped, not installed or published", async () => {
  const f = fixture();
  const permission = deferred<MediaStream>();
  const started = deferred<void>();
  f.devices.getUserMedia.mockImplementationOnce(() => {
    started.resolve();
    return permission.promise;
  });
  const capture = f.controller.setIntent("camera", true);
  await started.promise;
  await f.controller.leave();
  const late = new Track();
  permission.resolve(stream(late));
  await capture;
  expect(late.stops).toBe(1);
  expect(f.controller.getSnapshot().connection).toBe("left");
  expect(f.controller.getSnapshot().local.camera.track).toBeNull();
  expect(f.signaling.addTracks).not.toHaveBeenCalled();
});

test("superseded device captures cannot replace the latest preview", async () => {
  const f = fixture();
  const first = deferred<MediaStream>();
  const started = deferred<void>();
  f.devices.getUserMedia.mockImplementationOnce(() => {
    started.resolve();
    return first.promise;
  });
  const oldCapture = f.controller.setIntent("camera", true);
  await started.promise;
  await f.controller.setDevice("camera", "new");
  const late = new Track();
  first.resolve(stream(late));
  await oldCapture;
  expect(late.stops).toBe(1);
  expect(f.controller.getSnapshot().local.camera.track).toBe(f.tracks[0]!.asTrack());
});

test("receiver demand is advertised with no publication, then visible cameras alone are pulled", async () => {
  const f = fixture();
  const requested = { participantId: "visible", source: "camera" as const };
  await f.controller.setSubscriptions([requested], []);
  expect(f.signaling.setReceiverDemand).toHaveBeenLastCalledWith([requested]);
  expect(f.signaling.addTracks).not.toHaveBeenCalled();
  const publication: RemotePublication = {
    ...requested,
    id: "publication",
  };
  await f.controller.setSubscriptions(
    [requested],
    [publication, { ...publication, participantId: "hidden", id: "hidden" }],
  );
  expect(f.signaling.addTracks).toHaveBeenCalledTimes(1);
  expect(f.signaling.addTracks).toHaveBeenCalledWith("session-1", {
    tracks: [{ location: "remote", trackId: "publication", quality: "high" }],
  });
  expect(f.signaling.renegotiate).toHaveBeenCalledWith("session-1", {
    type: "answer",
    sdp: "local-answer",
  });
  await f.controller.setSubscriptions([], [publication]);
  expect(f.peers[0]!.closed).toBe(false);
  expect(f.peers[0]!.getTransceivers()[0]!.receiver.track.enabled).toBe(false);
});

test("a muted source is withdrawn and restored with a fresh publication, not an expired track", async () => {
  const f = fixture();
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  const track = f.tracks[0]!;
  track.muted = true;
  track.dispatchEvent(new Event("mute"));
  await f.controller.updateDemand(videoDemand);
  expect(f.controller.getSnapshot().local.camera.published).toBe(false);
  expect(f.peers[0]!.track).toBeNull();
  track.muted = false;
  track.dispatchEvent(new Event("unmute"));
  await f.controller.updateDemand(videoDemand);
  expect(f.peers).toHaveLength(1);
  expect(f.peers[0]!.getTransceivers()).toHaveLength(2);
  expect(f.controller.getSnapshot().local.camera.published).toBe(true);
  expect(f.tracks).toHaveLength(1);
});

test("screen capture is user initiated and an ended share is never silently recaptured", async () => {
  const f = fixture();
  await f.controller.updateDemand({ ...noDemand, screen: true });
  expect(f.devices.getDisplayMedia).not.toHaveBeenCalled();
  await f.controller.startScreenShare();
  expect(f.controller.getSnapshot().local.screen.published).toBe(true);
  f.tracks[0]!.readyState = "ended";
  f.tracks[0]!.dispatchEvent(new Event("ended"));
  await f.controller.reconnect();
  expect(f.devices.getDisplayMedia).toHaveBeenCalledTimes(1);
  expect(f.controller.getSnapshot().local.screen.intended).toBe(false);
  expect(f.controller.getSnapshot().local.screen.track).toBeNull();
});

test("cancelling the desktop screen picker does not report a meeting error or retry capture", async () => {
  const f = fixture();
  f.environment.getScreenCaptureFailure = async () => "cancelled";
  f.devices.getDisplayMedia.mockRejectedValueOnce(new Error("Invalid capture constraints"));
  await f.controller.startScreenShare();
  await f.controller.updateDemand({ ...noDemand, screen: true });
  expect(f.controller.getSnapshot().error).toBeNull();
  expect(f.controller.getSnapshot().local.screen.track).toBeNull();
  expect(f.controller.getSnapshot().local.screen.intended).toBe(false);
  expect(f.devices.getDisplayMedia).toHaveBeenCalledTimes(1);
});

test.each([
  ["permission-denied", "Allow screen recording"],
  ["no-sources", "No screens or windows"],
  ["unavailable", "Could not list"],
  ["timed-out", "timed out"],
] as const)(
  "desktop screen capture explains %s instead of invalid constraints",
  async (reason, message) => {
    const f = fixture();
    f.environment.getScreenCaptureFailure = async () => reason;
    f.devices.getDisplayMedia.mockRejectedValueOnce(new Error("Invalid capture constraints"));
    const error = await f.controller.startScreenShare().catch((error: Error) => error);
    if (!(error instanceof Error)) throw new Error("Expected screen capture to fail.");
    expect(error.message).toContain(message);
    expect(f.controller.getSnapshot().local.screen.track).toBeNull();
    expect(f.devices.getDisplayMedia).toHaveBeenCalledTimes(1);
  },
);

test("a local offer without a publication MID fails before allocating an SFU session", async () => {
  const f = fixture();
  const create = f.environment.createPeerConnection.bind(f.environment);
  f.environment.createPeerConnection = (servers) => {
    const pc = create(servers);
    const peer = f.peers.at(-1)!;
    const setLocal = peer.setLocalDescription.bind(peer);
    peer.setLocalDescription = async (description) => {
      await setLocal(description);
      Object.defineProperty(peer.getTransceivers()[0], "mid", { value: null });
    };
    return pc;
  };
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  expect(f.signaling.createSession).not.toHaveBeenCalled();
  expect(f.signaling.addTracks).not.toHaveBeenCalled();
  expect(f.controller.getSnapshot().error).toContain("Missing publication MID");
  expect(f.controller.getSnapshot().error).toContain("source=camera");
});

test("ICE failure fences the old connection and reconnect keeps capture without reopening a picker", async () => {
  const f = fixture();
  await f.controller.startScreenShare();
  await f.controller.updateDemand({ ...noDemand, screen: true });
  f.peers[0]!.fail();
  expect(f.peers[0]!.closed).toBe(true);
  await f.controller.reconnect();
  expect(f.peers).toHaveLength(2);
  expect(f.peers[1]!.track).toBe(f.tracks[0]!.asTrack());
  expect(f.devices.getDisplayMedia).toHaveBeenCalledTimes(1);
  expect(f.controller.getSnapshot().local.screen.published).toBe(true);
});

test("a stale session allocation is discarded after leave", async () => {
  const f = fixture();
  const allocation = deferred<{ sessionId: string }>();
  const started = deferred<void>();
  f.signaling.createSession = mock(() => {
    started.resolve();
    return allocation.promise;
  });
  await f.controller.setIntent("camera", true);
  const publish = f.controller.updateDemand(videoDemand);
  await started.promise;
  await f.controller.leave();
  allocation.resolve({ sessionId: "stale" });
  await publish;
  expect(f.signaling.discardSession).toHaveBeenCalledWith("stale");
  expect(f.signaling.addTracks).not.toHaveBeenCalled();
  expect(f.tracks[0]!.stops).toBe(1);
});

test("reconnect does not wait for an abandoned exchange and its late response is discarded", async () => {
  const f = fixture();
  const response = deferred<MediaExchange>();
  const started = deferred<void>();
  f.signaling.addTracks = mock(async () => {
    started.resolve();
    return response.promise;
  });
  await f.controller.setIntent("camera", true);
  const abandoned = f.controller.updateDemand(videoDemand);
  await started.promise;
  f.signaling.addTracks = mock(async () => ({
    sessionDescription: { type: "answer" as const, sdp: "new-sfu" },
    tracks: [{ mid: "0" }],
  }));
  await f.controller.reconnect();
  expect(f.peers).toHaveLength(2);
  expect(f.peers[0]!.closed).toBe(true);
  expect(f.controller.getSnapshot().local.camera.published).toBe(true);
  response.resolve({
    sessionDescription: { type: "answer", sdp: "stale-sfu" },
    tracks: [{ mid: "0" }],
  });
  await abandoned;
  expect(f.signaling.discardSession).toHaveBeenCalledWith("session-1");
  expect(f.peers[1]!.closed).toBe(false);
  expect(f.controller.getSnapshot().local.camera.published).toBe(true);
});

test("native intent is accepted before capture and cancellation during the handshake never opens a picker", async () => {
  const f = fixture();
  const intent = deferred<void>();
  f.environment.beginScreenCapture = () => intent.promise;
  const capture = f.controller.startScreenShare();
  expect(f.devices.getDisplayMedia).not.toHaveBeenCalled();
  await f.controller.stopScreenShare();
  intent.resolve();
  await capture;
  expect(f.devices.getDisplayMedia).not.toHaveBeenCalled();
  expect(f.controller.getSnapshot().local.screen.track).toBeNull();
});

test("accepted native intent proceeds to video-only screen capture", async () => {
  const f = fixture();
  const intent = deferred<void>();
  f.environment.beginScreenCapture = () => intent.promise;
  const capture = f.controller.startScreenShare();
  expect(f.devices.getDisplayMedia).not.toHaveBeenCalled();
  intent.resolve();
  await capture;
  expect(f.devices.getDisplayMedia).toHaveBeenCalledWith({
    video: mediaScreenConstraints(),
    audio: false,
  });
  expect(f.controller.getSnapshot().local.screen.intended).toBe(true);
});

test("all local sources and 11 remote participants share exactly two peer connections", async () => {
  const f = fixture();
  await f.controller.setIntent("microphone", true);
  await f.controller.setIntent("camera", true);
  await f.controller.startScreenShare();
  await f.controller.updateDemand({ microphone: true, camera: true, screen: true });
  const publications: RemotePublication[] = Array.from({ length: 11 }, (_, index) =>
    (["microphone", "camera", "screen"] as const).map((source) => ({
      participantId: `participant-${index}`,
      source,
      id: `${index}-${source}`,
    })),
  ).flat();
  await f.controller.setSubscriptions(publications, publications);
  expect(f.peers).toHaveLength(2);
  expect(f.peers[0]!.getTransceivers()).toHaveLength(3);
  expect(f.peers[1]!.getTransceivers()).toHaveLength(33);
  expect(f.controller.getSnapshot().remote).toHaveLength(33);
  await f.controller.updateDemand({ microphone: true, camera: false, screen: true });
  expect(f.peers[0]!.closed).toBe(false);
  expect(f.peers[0]!.getSenders()[0]!.track).toBe(f.tracks[0]!.asTrack());
  expect(f.peers[0]!.getSenders()[1]!.track).toBeNull();
  expect(f.peers[0]!.getSenders()[2]!.track).toBe(f.tracks[2]!.asTrack());
  expect(f.controller.getSnapshot().remote).toHaveLength(33);
});

test("a shared send PC cannot start the next SDP mutation before the first exchange completes", async () => {
  const f = fixture();
  await f.controller.setIntent("microphone", true);
  const firstResponse = deferred<MediaExchange>();
  const started = deferred<void>();
  const originalAdd = f.signaling.addTracks;
  let first = true;
  f.signaling.addTracks = mock(async (id, input) => {
    if (first) {
      first = false;
      started.resolve();
      return firstResponse.promise;
    }
    return originalAdd(id, input);
  });
  const publishing = f.controller.updateDemand({ microphone: true, camera: true, screen: false });
  await started.promise;
  const camera = f.controller.setIntent("camera", true);
  // Let capture finish while the microphone exchange is still in flight.
  await Promise.resolve();
  await Promise.resolve();
  expect(f.peers).toHaveLength(1);
  expect(f.peers[0]!.getTransceivers()).toHaveLength(1);
  expect(f.signaling.addTracks).toHaveBeenCalledTimes(1);
  firstResponse.resolve({
    sessionDescription: { type: "answer", sdp: "sfu:0" },
    tracks: [{ mid: "0" }],
  });
  await publishing;
  await camera;
  expect(f.peers).toHaveLength(1);
  expect(f.peers[0]!.getTransceivers()).toHaveLength(2);
  expect(f.controller.getSnapshot().local.microphone.published).toBe(true);
  expect(f.controller.getSnapshot().local.camera.published).toBe(true);
});

test("saved input defaults and audio processing apply before capture without enabling a source", async () => {
  const f = fixture();
  await f.controller.applyDevicePreferences({
    microphoneId: "microphone",
    cameraId: "selected-camera",
    noiseSuppression: false,
  });
  expect(f.devices.getUserMedia).not.toHaveBeenCalled();
  await f.controller.setIntent("microphone", true);
  expect(f.devices.getUserMedia).toHaveBeenLastCalledWith({
    audio: {
      deviceId: { exact: "microphone" },
      noiseSuppression: false,
      echoCancellation: true,
      autoGainControl: true,
    },
    video: false,
  });
  await f.controller.updateDemand({ microphone: true, camera: false, screen: false });
  await f.controller.setAudioProcessing({ noiseSuppression: true });
  expect(f.devices.getUserMedia).toHaveBeenLastCalledWith({
    audio: {
      deviceId: { exact: "microphone" },
      noiseSuppression: true,
      echoCancellation: true,
      autoGainControl: true,
    },
    video: false,
  });
  expect(f.tracks[0]!.stops).toBe(1);
  expect(f.peers[0]!.getSenders().at(-1)!.track).toBe(f.tracks[1]!.asTrack());
  expect(f.controller.getSnapshot().local.microphone.published).toBe(true);
  expect(f.controller.getSnapshot().local.camera.intended).toBe(false);
});

test("a missing saved camera uses the default and restores the saved choice when it returns", async () => {
  const f = fixture();
  await f.controller.applyDevicePreferences({
    microphoneId: "missing-mic",
    cameraId: "missing-camera",
    noiseSuppression: true,
  });
  await f.controller.setIntent("camera", true);
  expect(f.devices.getUserMedia).toHaveBeenLastCalledWith({
    audio: false,
    video: mediaVideoConstraints(""),
  });
  f.availableDevices.push(device("videoinput", "missing-camera"));
  await f.controller.enumerateDevices();
  expect(f.devices.getUserMedia).toHaveBeenLastCalledWith({
    audio: false,
    video: mediaVideoConstraints("missing-camera"),
  });
  expect(f.tracks[0]!.stops).toBe(1);
  expect(f.controller.getSnapshot().local.microphone.intended).toBe(false);
});

test("devicechange replaces a lost active camera without ending the call or changing intent", async () => {
  const f = fixture();
  await f.controller.setDevice("camera", "selected-camera");
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  f.tracks[0]!.deviceId = "selected-camera";
  f.availableDevices.splice(
    f.availableDevices.findIndex((item) => item.deviceId === "selected-camera"),
    1,
  );
  const replaced = deferred<void>();
  const unsubscribe = f.controller.subscribe(() => {
    if (f.controller.getSnapshot().local.camera.track !== f.tracks[0]!.asTrack())
      replaced.resolve();
  });
  f.deviceEvents.dispatchEvent(new Event("devicechange"));
  await replaced.promise;
  await f.controller.updateDemand(videoDemand);
  unsubscribe();
  expect(f.devices.getUserMedia).toHaveBeenLastCalledWith({
    audio: false,
    video: mediaVideoConstraints(""),
  });
  expect(f.tracks[0]!.stops).toBe(1);
  expect(f.controller.getSnapshot().local.camera.intended).toBe(true);
  expect(f.controller.getSnapshot().local.camera.published).toBe(true);
  expect(f.peers).toHaveLength(1);
  expect(f.peers[0]!.closed).toBe(false);
});

test("a late lost-device capture cannot replace the fallback preview", async () => {
  const f = fixture();
  await f.controller.setDevice("camera", "selected-camera");
  const pending = deferred<MediaStream>();
  const started = deferred<void>();
  f.devices.getUserMedia.mockImplementationOnce(() => {
    started.resolve();
    return pending.promise;
  });
  const original = f.controller.setIntent("camera", true);
  await started.promise;
  f.availableDevices.splice(
    f.availableDevices.findIndex((item) => item.deviceId === "selected-camera"),
    1,
  );
  await f.controller.enumerateDevices();
  const fallback = f.controller.getSnapshot().local.camera.track;
  const stale = new Track();
  pending.resolve(stream(stale));
  await original;
  expect(stale.stops).toBe(1);
  expect(f.controller.getSnapshot().local.camera.track).toBe(fallback);
  expect(f.controller.getSnapshot().local.camera.intended).toBe(true);
});

test("unplug between enumeration and capture retries default, but permission denial never retries", async () => {
  const f = fixture();
  await f.controller.setDevice("camera", "selected-camera");
  f.devices.getUserMedia.mockRejectedValueOnce(new DOMException("Unplugged", "NotFoundError"));
  await f.controller.setIntent("camera", true);
  expect(f.devices.getUserMedia).toHaveBeenCalledTimes(2);
  expect(f.devices.getUserMedia).toHaveBeenLastCalledWith({
    audio: false,
    video: mediaVideoConstraints(""),
  });
  const preview = f.controller.getSnapshot().local.camera.track;
  f.devices.getUserMedia.mockRejectedValueOnce(new DOMException("Denied", "NotAllowedError"));
  let failure: Error | undefined;
  try {
    await f.controller.setDevice("camera", "new");
  } catch (error) {
    if (error instanceof Error) failure = error;
  }
  expect(failure?.message).toBe("Denied");
  expect(f.devices.getUserMedia).toHaveBeenCalledTimes(3);
  expect(f.controller.getSnapshot().local.camera.track).toBe(preview);
  expect(f.tracks[0]!.stops).toBe(0);
});

test("camera loss recovers an intended source, but leave removes device listeners and never recaptures", async () => {
  const f = fixture();
  await f.controller.setIntent("camera", true);
  f.tracks[0]!.readyState = "ended";
  const replaced = deferred<void>();
  const unsubscribe = f.controller.subscribe(() => {
    if (
      f.controller.getSnapshot().local.camera.track &&
      f.controller.getSnapshot().local.camera.track !== f.tracks[0]!.asTrack()
    )
      replaced.resolve();
  });
  f.tracks[0]!.dispatchEvent(new Event("ended"));
  await replaced.promise;
  unsubscribe();
  expect(f.controller.getSnapshot().local.camera.intended).toBe(true);
  await f.controller.leave();
  const captures = f.devices.getUserMedia.mock.calls.length;
  f.deviceEvents.dispatchEvent(new Event("devicechange"));
  await f.controller.enumerateDevices();
  expect(f.devices.getUserMedia).toHaveBeenCalledTimes(captures);
  expect(f.controller.getSnapshot().local.camera.track).toBeNull();
});

test("a stale device scan cannot override a newer explicit device selection", async () => {
  const f = fixture();
  await f.controller.setIntent("camera", true);
  const staleDevices = deferred<MediaDeviceInfo[]>();
  f.devices.enumerateDevices.mockImplementationOnce(() => staleDevices.promise);
  const staleScan = f.controller.enumerateDevices();
  await f.controller.setDevice("camera", "new");
  const selected = f.controller.getSnapshot().local.camera.track;
  staleDevices.resolve([]);
  await staleScan;
  expect(f.devices.getUserMedia).toHaveBeenCalledTimes(2);
  expect(f.devices.getUserMedia).toHaveBeenLastCalledWith({
    audio: false,
    video: mediaVideoConstraints("new"),
  });
  expect(f.controller.getSnapshot().local.camera.track).toBe(selected);
});

test("a lost camera publication is withdrawn even when fallback capture fails", async () => {
  const f = fixture();
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  const failed = deferred<void>();
  const unsubscribe = f.controller.subscribe(() => {
    if (f.controller.getSnapshot().error === "Camera unavailable") failed.resolve();
  });
  f.devices.getUserMedia.mockRejectedValueOnce(
    new DOMException("Camera unavailable", "NotAllowedError"),
  );
  f.tracks[0]!.readyState = "ended";
  f.tracks[0]!.dispatchEvent(new Event("ended"));
  await failed.promise;
  await f.controller.updateDemand(videoDemand);
  unsubscribe();
  expect(f.signaling.closeTracks).toHaveBeenCalledWith("session-1", {
    tracks: [{ mid: "0" }],
    force: true,
  });
  expect(f.controller.getSnapshot().local.camera.published).toBe(false);
  expect(f.controller.getSnapshot().local.camera.intended).toBe(true);
  expect(f.controller.getSnapshot().local.camera.track).toBeNull();
});

test("pending closure prevents rapid republication until the backend confirms the old track closed", async () => {
  jest.useFakeTimers();
  const f = fixture();
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  let pending = true;
  f.signaling.closeTracks = mock(async (): ReturnType<MeetingMediaSignaling["closeTracks"]> => {
    if (pending) {
      pending = false;
      return { status: "pending", canReopen: false, retryAfterMs: 250 };
    }
    return { status: "closed", canReopen: true, retryAfterMs: 0 };
  });
  await f.controller.updateDemand(noDemand);
  await f.controller.updateDemand(videoDemand);
  expect(f.signaling.addTracks).toHaveBeenCalledTimes(1);
  expect(f.controller.getSnapshot().local.camera.published).toBe(false);
  expect(f.peers[0]!.track).toBeNull();
  jest.advanceTimersByTime(250);
  await f.controller.updateDemand(videoDemand);
  expect(f.signaling.closeTracks).toHaveBeenCalledTimes(2);
  expect(f.signaling.addTracks).toHaveBeenCalledTimes(2);
  expect(f.controller.getSnapshot().local.camera.published).toBe(true);
  expect(f.peers).toHaveLength(1);
});

test("a failed receiving allocation retries only receive and keeps healthy outgoing media", async () => {
  jest.useFakeTimers();
  const f = fixture();
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  const originalCreate = f.signaling.createSession;
  let failReceive = true;
  f.signaling.createSession = mock(async (direction, generation) => {
    if (direction === "receive" && failReceive) {
      failReceive = false;
      throw new Error("The meeting changed. Try again.");
    }
    return originalCreate(direction, generation);
  });
  const publication: RemotePublication = {
    participantId: "other",
    source: "camera",
    id: "remote-camera",
  };
  await f.controller.setSubscriptions([publication], [publication]);
  expect(f.peers[0]!.closed).toBe(false);
  expect(f.peers[0]!.track).toBe(f.tracks[0]!.asTrack());
  expect(f.controller.getSnapshot().local.camera.published).toBe(true);
  expect(f.peers[1]!.closed).toBe(true);
  expect(f.signaling.discardSession).not.toHaveBeenCalledWith("session-1");
  jest.advanceTimersByTime(1000);
  await f.controller.updateDemand(videoDemand);
  expect(f.peers[0]!.closed).toBe(false);
  expect(f.controller.getSnapshot().remote).toHaveLength(1);
  expect(f.controller.getSnapshot().local.camera.published).toBe(true);
  expect(f.devices.getUserMedia).toHaveBeenCalledTimes(1);
});

test("camera demand restored before queued cleanup cannot leave an empty sender", async () => {
  const f = fixture();
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  const withdrawn = f.controller.updateDemand(noDemand);
  const restored = f.controller.updateDemand(videoDemand);
  await Promise.all([withdrawn, restored]);
  expect(f.peers[0]!.getSenders().at(-1)!.track).toBe(f.tracks[0]!.asTrack());
  expect(f.controller.getSnapshot().local.camera.published).toBe(true);
  expect(f.tracks[0]!.stops).toBe(0);
  expect(f.peers[0]!.closed).toBe(false);
});

test("camera visibility restored before queued cleanup cannot retain a disabled black-frame receiver", async () => {
  const f = fixture();
  const publication: RemotePublication = {
    participantId: "other",
    source: "camera",
    id: "remote-camera",
  };
  await f.controller.setSubscriptions([publication], [publication]);
  const original = f.controller.getSnapshot().remote[0]!.track;
  const hidden = f.controller.setSubscriptions([], [publication]);
  expect(original.enabled).toBe(false);
  expect(f.controller.getSnapshot().remote).toHaveLength(0);
  const visible = f.controller.setSubscriptions([publication], [publication]);
  expect(f.controller.getSnapshot().remote).toHaveLength(0);
  await Promise.all([hidden, visible]);
  expect(f.controller.getSnapshot().remote).toHaveLength(1);
  expect(f.controller.getSnapshot().remote[0]!.track.enabled).toBe(true);
  expect(f.peers[0]!.closed).toBe(false);
});

test("resubscribing a reused MID restores its disabled receiver even without another track event", async () => {
  const f = fixture();
  const publication: RemotePublication = {
    participantId: "other",
    source: "camera",
    id: "remote-camera",
  };
  await f.controller.setSubscriptions([publication], [publication]);
  const original = f.controller.getSnapshot().remote[0]!.track;
  await f.controller.setSubscriptions([], [publication]);
  expect(original.enabled).toBe(false);
  expect(f.controller.getSnapshot().remote).toHaveLength(0);
  f.signaling.addTracks = mock(async (): Promise<MediaExchange> => ({
    sessionDescription: { type: "offer", sdp: "sfu:0" },
    tracks: [{ mid: "0" }],
    requiresImmediateRenegotiation: true,
  }));
  // Retain the existing receiver, as a negotiated SFU transceiver can be reused.
  f.peers[0]!.setRemoteDescription = async () => {};
  await f.controller.setSubscriptions([publication], [publication]);
  expect(f.controller.getSnapshot().remote).toHaveLength(1);
  expect(f.controller.getSnapshot().remote[0]!.track).toBe(original);
  expect(original.enabled).toBe(true);
  expect(f.peers[0]!.closed).toBe(false);
});

test("a stale publication refresh retries its replacement without dropping receiver demand or healthy audio", async () => {
  const f = fixture();
  const microphone: RemotePublication = {
    id: "audio",
    participantId: "other",
    source: "microphone",
  };
  const oldCamera: RemotePublication = {
    id: "old-camera",
    participantId: "other",
    source: "camera",
  };
  const newCamera = { ...oldCamera, id: "new-camera" };
  await f.controller.setSubscriptions([microphone, oldCamera], [microphone]);
  const audioTrack = f.controller.getSnapshot().remote[0]!.track;
  const originalAdd = f.signaling.addTracks;
  f.signaling.addTracks = mock<MeetingMediaSignaling["addTracks"]>(async (id, input) => {
    if (
      input.tracks.some((track) => track.location === "remote" && track.trackId === oldCamera.id)
    ) {
      throw new PublicationChangedError([microphone, newCamera]);
    }
    return originalAdd(id, input);
  });
  await f.controller.setSubscriptions([microphone, oldCamera], [microphone, oldCamera]);
  await f.controller.updateDemand(noDemand);
  expect(f.peers).toHaveLength(1);
  expect(f.peers[0]!.closed).toBe(false);
  expect(f.signaling.discardSession).not.toHaveBeenCalled();
  expect(
    f.controller.getSnapshot().remote.find((item) => item.publication.id === microphone.id)?.track,
  ).toBe(audioTrack);
  expect(
    f.controller.getSnapshot().remote.some((item) => item.publication.id === newCamera.id),
  ).toBe(true);
  expect(audioTrack.enabled).toBe(true);
  expect(f.signaling.setReceiverDemand).toHaveBeenLastCalledWith([microphone, oldCamera]);
});

test("a server-retired publication is restored even when authorized demand never changes locally", async () => {
  const f = fixture();
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  f.controller.observePublishedTracks(["session-1:0"]);
  let retired = true;
  f.signaling.setReceiverDemand = mock(async () => {
    const closedPublications = retired ? [{ connectionId: "session-1", mid: "0" }] : [];
    retired = false;
    return { closedPublications };
  });
  f.controller.observePublishedTracks([]);
  await f.controller.heartbeat();
  await f.controller.updateDemand(videoDemand);
  expect(f.signaling.closeTracks).toHaveBeenCalledWith("session-1", {
    tracks: [{ mid: "0" }],
    force: true,
  });
  expect(f.signaling.addTracks).toHaveBeenCalledTimes(2);
  expect(f.devices.getUserMedia).toHaveBeenCalledTimes(1);
  expect(f.peers[0]!.getSenders().at(-1)!.track).toBe(f.tracks[0]!.asTrack());
  expect(f.controller.getSnapshot().local.camera.published).toBe(true);
});

test("an unconfirmed publication absent from an older snapshot does not trigger teardown", async () => {
  const f = fixture();
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  const heartbeats = f.signaling.setReceiverDemand;
  const count = mock<MeetingMediaSignaling["setReceiverDemand"]>(heartbeats);
  f.signaling.setReceiverDemand = count;
  f.controller.observePublishedTracks([]);
  expect(count).not.toHaveBeenCalled();
  expect(f.signaling.closeTracks).not.toHaveBeenCalled();
  expect(f.controller.getSnapshot().local.camera.published).toBe(true);
});

test("capture and sender caps bound all sources, and participant tiers update the live camera", async () => {
  const f = fixture();
  await f.controller.setIntent("microphone", true);
  await f.controller.setIntent("camera", true);
  await f.controller.startScreenShare();
  await f.controller.updateDemand({ microphone: true, camera: true, screen: true });
  expect(f.devices.getUserMedia).toHaveBeenLastCalledWith({
    audio: false,
    video: mediaVideoConstraints(""),
  });
  expect(f.devices.getDisplayMedia).toHaveBeenCalledWith({
    video: mediaScreenConstraints(),
    audio: false,
  });
  expect(f.tracks.map((track) => track.contentHint)).toEqual(["", "motion", "detail"]);
  const senders = f.peers[0]!.getSenders();
  expect(senders.map((sender) => sender.getParameters().encodings)).toEqual([
    [{ maxBitrate: 32_000 }],
    [
      lowEncoding,
      { rid: "h", active: true, maxBitrate: 900_000, maxFramerate: 24, scaleResolutionDownBy: 1 },
    ],
    [{ maxBitrate: 1_500_000, maxFramerate: 15 }],
  ]);
  const camera = senders[1]!;
  f.controller.setParticipantCount(4);
  expect(camera.getParameters().encodings).toEqual([
    lowEncoding,
    { rid: "h", active: true, maxBitrate: 550_000, maxFramerate: 24, scaleResolutionDownBy: 1.5 },
  ]);
  f.controller.setParticipantCount(5);
  expect(camera.getParameters().encodings).toEqual([
    lowEncoding,
    { rid: "h", active: true, maxBitrate: 300_000, maxFramerate: 15, scaleResolutionDownBy: 2 },
  ]);
  f.controller.setParticipantCount(8);
  expect(camera.setParameters).toHaveBeenCalledTimes(2);
  f.controller.setParticipantCount(9);
  expect(camera.setParameters).toHaveBeenCalledTimes(2);
  f.controller.setParticipantCount(10);
  expect(camera.getParameters().encodings).toEqual([
    lowEncoding,
    { rid: "h", active: false, maxBitrate: 150_000, maxFramerate: 15, scaleResolutionDownBy: 4 },
  ]);
  f.controller.setParticipantCount(0);
  expect(camera.getParameters().encodings).toEqual([
    lowEncoding,
    { rid: "h", active: true, maxBitrate: 900_000, maxFramerate: 24, scaleResolutionDownBy: 1 },
  ]);
});

test("camera publication uses the filmstrip tier during a screen share even with two participants", async () => {
  const f = fixture();
  f.controller.setParticipantCount(2);
  f.controller.setScreenSharing(true);
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  expect(f.peers[0]!.getSenders()[0]!.getParameters().encodings).toEqual([
    lowEncoding,
    { rid: "h", active: false, maxBitrate: 150_000, maxFramerate: 15, scaleResolutionDownBy: 4 },
  ]);
});

test("screen sharing lowers a live camera encoding and restores its participant tier", async () => {
  const f = fixture();
  f.controller.setParticipantCount(4);
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  const camera = f.peers[0]!.getSenders()[0]!;
  f.controller.setScreenSharing(true);
  expect(camera.setParameters).toHaveBeenLastCalledWith(
    expect.objectContaining({
      encodings: [
        lowEncoding,
        {
          rid: "h",
          active: false,
          maxBitrate: 150_000,
          maxFramerate: 15,
          scaleResolutionDownBy: 4,
        },
      ],
    }),
  );
  f.controller.setScreenSharing(false);
  expect(camera.setParameters).toHaveBeenLastCalledWith(
    expect.objectContaining({
      encodings: [
        lowEncoding,
        {
          rid: "h",
          active: true,
          maxBitrate: 550_000,
          maxFramerate: 24,
          scaleResolutionDownBy: 1.5,
        },
      ],
    }),
  );
  expect(camera.setParameters).toHaveBeenCalledTimes(2);
});

test("simultaneous publications and their closures each use one signaling batch", async () => {
  const f = fixture();
  await f.controller.setIntent("microphone", true);
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand({ microphone: true, camera: true, screen: false });
  expect(f.signaling.addTracks).toHaveBeenCalledTimes(1);
  expect(f.signaling.addTracks).toHaveBeenCalledWith("session-1", {
    sessionDescription: { type: "offer", sdp: "local-offer" },
    tracks: [
      { location: "local", mid: "0", source: "microphone" },
      { location: "local", mid: "1", source: "camera" },
    ],
  });
  await f.controller.updateDemand(noDemand);
  expect(f.signaling.closeTracks).toHaveBeenCalledTimes(1);
  expect(f.signaling.closeTracks).toHaveBeenCalledWith("session-1", {
    tracks: [{ mid: "0" }, { mid: "1" }],
    force: true,
  });
  expect(f.peers[0]!.getSenders().map((sender) => sender.track)).toEqual([null, null]);
});

test("subscriptions and closures are batched within the 48-track contract limit", async () => {
  const f = fixture();
  const publications: RemotePublication[] = Array.from({ length: 50 }, (_, index) => ({
    id: `publication-${index}`,
    participantId: `participant-${index}`,
    source: "camera",
  }));
  await f.controller.setSubscriptions(publications, publications);
  expect(f.signaling.addTracks).toHaveBeenCalledTimes(2);
  expect(f.signaling.addTracks).toHaveBeenNthCalledWith(1, "session-1", {
    tracks: publications.slice(0, 48).map((publication) => ({
      location: "remote",
      quality: "high",
      trackId: publication.id,
    })),
  });
  expect(f.controller.getSnapshot().remote.map((item) => item.publication.id)).toEqual(
    publications.map((publication) => publication.id),
  );
  await f.controller.setSubscriptions([], publications);
  expect(f.signaling.closeTracks).toHaveBeenCalledTimes(2);
  expect(f.signaling.closeTracks).toHaveBeenNthCalledWith(2, "session-1", {
    tracks: [{ mid: "48" }, { mid: "49" }],
    force: true,
  });
  expect(f.controller.getSnapshot().remote).toHaveLength(0);
});

test("idle send transport is discarded after 15 seconds without stopping preview", async () => {
  jest.useFakeTimers();
  const f = fixture();
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  await f.controller.updateDemand(noDemand);
  jest.advanceTimersByTime(14_999);
  expect(f.peers[0]!.closed).toBe(false);
  jest.advanceTimersByTime(1);
  expect(f.peers[0]!.closed).toBe(true);
  expect(f.signaling.discardSession).toHaveBeenCalledWith("session-1");
  expect(f.tracks[0]!.stops).toBe(0);
  expect(f.controller.getSnapshot().connection).toBe("idle");
  expect(f.controller.getSnapshot().error).toBeNull();
  await f.controller.updateDemand(videoDemand);
  expect(f.peers).toHaveLength(2);
  expect(f.controller.getSnapshot().local.camera.published).toBe(true);
});

test("returning demand cancels idle teardown for both directions", async () => {
  jest.useFakeTimers();
  const f = fixture();
  const publication: RemotePublication = { id: "remote", participantId: "other", source: "camera" };
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  await f.controller.setSubscriptions([publication], [publication]);
  await f.controller.updateDemand(noDemand);
  await f.controller.setSubscriptions([], []);
  jest.advanceTimersByTime(10_000);
  await f.controller.updateDemand(videoDemand);
  await f.controller.setSubscriptions([publication], [publication]);
  jest.advanceTimersByTime(15_000);
  expect(f.peers).toHaveLength(2);
  expect(f.peers.every((peer) => !peer.closed)).toBe(true);
  expect(f.controller.getSnapshot().remote).toHaveLength(1);
});

test("idle receive teardown restores demand before a publication returns", async () => {
  jest.useFakeTimers();
  const f = fixture();
  const publication: RemotePublication = { id: "remote", participantId: "other", source: "camera" };
  await f.controller.setSubscriptions([publication], [publication]);
  await f.controller.setSubscriptions([publication], []);
  const write = mock(f.signaling.setReceiverDemand);
  f.signaling.setReceiverDemand = write;
  jest.advanceTimersByTime(15_000);
  expect(f.peers[0]!.closed).toBe(true);
  expect(f.signaling.discardSession).toHaveBeenCalledWith("session-1");
  await f.controller.setSubscriptions([publication], [publication]);
  expect(write).toHaveBeenCalledWith([publication]);
  expect(f.controller.getSnapshot().remote).toHaveLength(1);
});

test("local changes and publication discovery skip redundant demand heartbeats", async () => {
  const f = fixture();
  const publication: RemotePublication = { id: "remote", participantId: "other", source: "camera" };
  await f.controller.setSubscriptions([publication], []);
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  await f.controller.setSubscriptions([publication], [publication]);
  await f.controller.setDevice("camera", "selected-camera");
  expect(f.signaling.setReceiverDemand).toHaveBeenCalledTimes(1);
  expect(f.controller.getSnapshot().local.camera.published).toBe(true);
  expect(f.controller.getSnapshot().remote).toHaveLength(1);
  await f.controller.heartbeat();
  expect(f.signaling.setReceiverDemand).toHaveBeenCalledTimes(2);
  await f.controller.setSubscriptions([], []);
  expect(f.signaling.setReceiverDemand).toHaveBeenCalledTimes(3);
});

test("receive recovery re-advertises demand before resubscribing", async () => {
  jest.useFakeTimers();
  const f = fixture();
  const publication: RemotePublication = { id: "remote", participantId: "other", source: "camera" };
  await f.controller.setSubscriptions([publication], [publication]);
  f.peers[0]!.fail();
  jest.advanceTimersByTime(1000);
  await f.controller.updateDemand(noDemand);
  expect(f.signaling.setReceiverDemand).toHaveBeenCalledTimes(2);
  expect(f.signaling.setReceiverDemand).toHaveBeenLastCalledWith([publication]);
  expect(f.controller.getSnapshot().remote).toHaveLength(1);
  expect(f.peers).toHaveLength(2);
});

test("new transports reuse ICE at 45 minutes and refresh after 11 hours or explicit reconnect", async () => {
  jest.useFakeTimers();
  const f = fixture(false);
  const initial = [{ urls: "turn:initial.test" }];
  const refreshed = [{ urls: "turn:refreshed.test" }];
  f.signaling.getIceServers = mock(async () => refreshed);
  await f.controller.attachSignaling(f.signaling, initial);
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  expect(f.signaling.getIceServers).not.toHaveBeenCalled();
  await f.controller.updateDemand(noDemand);
  jest.advanceTimersByTime(45 * 60_000);
  await f.controller.updateDemand(videoDemand);
  expect(f.signaling.getIceServers).not.toHaveBeenCalled();
  expect(f.iceConfigurations).toEqual([initial, initial]);
  await f.controller.updateDemand(noDemand);
  jest.advanceTimersByTime((11 * 60 - 45) * 60_000);
  await f.controller.updateDemand(videoDemand);
  expect(f.signaling.getIceServers).toHaveBeenCalledTimes(1);
  expect(f.iceConfigurations).toEqual([initial, initial, refreshed]);
  await f.controller.reconnect();
  expect(f.signaling.getIceServers).toHaveBeenCalledTimes(2);
  expect(f.iceConfigurations).toEqual([initial, initial, refreshed, refreshed]);
});

test("ICE refresh failure falls back to the existing configuration", async () => {
  const f = fixture(false);
  const initial = [{ urls: "turn:initial.test" }];
  f.signaling.getIceServers = mock(async () => {
    throw new Error("Offline");
  });
  await f.controller.attachSignaling(f.signaling, initial);
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  await f.controller.reconnect();
  expect(f.iceConfigurations).toEqual([initial, initial]);
  expect(f.controller.getSnapshot().local.camera.published).toBe(true);
});

test("credential age renews both younger live peers without a media change", async () => {
  jest.useFakeTimers();
  const f = fixture(false);
  const rotated = [{ urls: "turn:rotated.test" }];
  f.signaling.getIceServers = mock(async () => rotated);
  await f.controller.attachSignaling(f.signaling, [{ urls: "turn:initial.test" }]);
  jest.advanceTimersByTime(10 * 60 * 60_000);
  const publication: RemotePublication = { id: "remote", participantId: "other", source: "camera" };
  await f.controller.setSubscriptions([publication], [publication]);
  const receiver = f.peers[0]!;
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  const sender = f.peers[1]!;
  const capture = f.controller.getSnapshot().local.camera.track;
  jest.advanceTimersByTime(60 * 60_000 - 1);
  expect(f.signaling.getIceServers).not.toHaveBeenCalled();
  expect(receiver.closed).toBe(false);
  jest.advanceTimersByTime(1);
  await f.controller.updateDemand(videoDemand);
  await f.controller.updateDemand(videoDemand);
  expect(receiver.closed).toBe(true);
  expect(sender.closed).toBe(true);
  expect(f.signaling.getIceServers).toHaveBeenCalledTimes(1);
  expect(f.iceConfigurations.slice(2)).toEqual([rotated, rotated]);
  expect(f.controller.getSnapshot().remote).toHaveLength(1);
  expect(f.controller.getSnapshot().local.camera).toMatchObject({
    track: capture,
    published: true,
  });
  expect(f.tracks[0]!.stops).toBe(0);
  expect(f.devices.getUserMedia).toHaveBeenCalledTimes(1);
  jest.advanceTimersByTime(11 * 60 * 60_000);
  await f.controller.updateDemand(videoDemand);
  await f.controller.updateDemand(videoDemand);
  expect(f.signaling.getIceServers).toHaveBeenCalledTimes(2);
  expect(f.peers).toHaveLength(6);
  expect(f.controller.getSnapshot().local.camera.published).toBe(true);
  await f.controller.leave();
  jest.advanceTimersByTime(11 * 60 * 60_000);
  expect(f.signaling.getIceServers).toHaveBeenCalledTimes(2);
});

test("failed proactive renewal keeps live peers and retries without waiting for another media change", async () => {
  jest.useFakeTimers();
  const f = fixture(false);
  const rotated = [{ urls: "turn:rotated.test" }];
  const refresh = mock(async () => rotated);
  refresh.mockRejectedValueOnce(new Error("Offline"));
  f.signaling.getIceServers = refresh;
  await f.controller.attachSignaling(f.signaling, [{ urls: "turn:initial.test" }]);
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  const sender = f.peers[0]!;
  jest.advanceTimersByTime(11 * 60 * 60_000);
  await f.controller.updateDemand(videoDemand);
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(sender.closed).toBe(false);
  expect(f.controller.getSnapshot().local.camera.published).toBe(true);
  jest.advanceTimersByTime(60_000);
  await f.controller.updateDemand(videoDemand);
  await f.controller.updateDemand(videoDemand);
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(sender.closed).toBe(true);
  expect(f.iceConfigurations.at(-1)).toEqual(rotated);
  expect(f.controller.getSnapshot().local.camera.published).toBe(true);
});

test("renewal preserves healthy peers while pending and honors demand withdrawn before replacement", async () => {
  jest.useFakeTimers();
  const f = fixture(false);
  const servers = deferred<RTCIceServer[]>();
  const started = deferred<void>();
  f.signaling.getIceServers = mock(() => {
    started.resolve();
    return servers.promise;
  });
  await f.controller.attachSignaling(f.signaling, [{ urls: "turn:initial.test" }]);
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  const publication: RemotePublication = { id: "remote", participantId: "other", source: "camera" };
  await f.controller.setSubscriptions([publication], [publication]);
  jest.advanceTimersByTime(11 * 60 * 60_000);
  await started.promise;
  expect(f.peers.every((peer) => !peer.closed)).toBe(true);
  expect(f.controller.getSnapshot().local.camera.published).toBe(true);
  const withdrawn = f.controller.updateDemand(noDemand);
  const unsubscribed = f.controller.setSubscriptions([], []);
  expect(f.peers[0]!.track).toBeNull();
  servers.resolve([{ urls: "turn:rotated.test" }]);
  await Promise.all([withdrawn, unsubscribed]);
  await f.controller.updateDemand(noDemand);
  expect(f.peers).toHaveLength(2);
  expect(f.peers.every((peer) => peer.closed)).toBe(true);
  expect(f.controller.getSnapshot().remote).toHaveLength(0);
  expect(f.controller.getSnapshot().local.camera).toMatchObject({
    intended: true,
    published: false,
    track: f.tracks[0]!.asTrack(),
  });
  expect(f.tracks[0]!.stops).toBe(0);
});

test("leave prevents a pending credential renewal from recovering peers", async () => {
  jest.useFakeTimers();
  const f = fixture(false);
  const servers = deferred<RTCIceServer[]>();
  const started = deferred<void>();
  f.signaling.getIceServers = mock(() => {
    started.resolve();
    return servers.promise;
  });
  await f.controller.attachSignaling(f.signaling, [{ urls: "turn:initial.test" }]);
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  jest.advanceTimersByTime(11 * 60 * 60_000);
  await started.promise;
  const reconnecting = f.controller.reconnect();
  await f.controller.leave();
  servers.resolve([{ urls: "turn:rotated.test" }]);
  await reconnecting;
  jest.advanceTimersByTime(12 * 60 * 60_000);
  expect(f.signaling.getIceServers).toHaveBeenCalledTimes(1);
  expect(f.peers).toHaveLength(1);
  expect(f.peers[0]!.closed).toBe(true);
  expect(f.controller.getSnapshot().connection).toBe("left");
});

test("reconnect shares pending credential renewal instead of rotating its replacement again", async () => {
  jest.useFakeTimers();
  const f = fixture(false);
  const servers = deferred<RTCIceServer[]>();
  const started = deferred<void>();
  f.signaling.getIceServers = mock(() => {
    started.resolve();
    return servers.promise;
  });
  await f.controller.attachSignaling(f.signaling, [{ urls: "turn:initial.test" }]);
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  jest.advanceTimersByTime(11 * 60 * 60_000);
  await started.promise;
  const reconnecting = f.controller.reconnect();
  await Promise.resolve();
  const rotated = [{ urls: "turn:rotated.test" }];
  servers.resolve(rotated);
  await reconnecting;
  expect(f.signaling.getIceServers).toHaveBeenCalledTimes(1);
  expect(f.iceConfigurations.at(-1)).toEqual(rotated);
  expect(f.peers).toHaveLength(2);
  expect(f.controller.getSnapshot().local.camera.published).toBe(true);
});

test("local meetings without TURN do not rotate healthy peers", async () => {
  jest.useFakeTimers();
  const f = fixture(false);
  f.signaling.getIceServers = mock(async () => []);
  await f.controller.attachSignaling(f.signaling, []);
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  jest.advanceTimersByTime(24 * 60 * 60_000);
  await f.controller.updateDemand(videoDemand);
  expect(f.signaling.getIceServers).not.toHaveBeenCalled();
  expect(f.peers).toHaveLength(1);
  expect(f.peers[0]!.closed).toBe(false);
  expect(f.controller.getSnapshot().local.camera.published).toBe(true);
});

test("stale capture mute events cannot detach the replacement sender", async () => {
  const f = fixture();
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  const old = f.tracks[0]!;
  await f.controller.setDevice("camera", "selected-camera");
  old.dispatchEvent(new Event("mute"));
  old.dispatchEvent(new Event("unmute"));
  await f.controller.updateDemand(videoDemand);
  expect(f.peers[0]!.getSenders().at(-1)!.track).toBe(f.tracks[1]!.asTrack());
  expect(f.controller.getSnapshot().local.camera.published).toBe(true);
  expect(f.signaling.addTracks).toHaveBeenCalledTimes(2);
});

test("local media and connection updates preserve the remote array reference", async () => {
  const f = fixture();
  const publication: RemotePublication = { id: "remote", participantId: "other", source: "camera" };
  await f.controller.setSubscriptions([publication], [publication]);
  const remote = f.controller.getSnapshot().remote;
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  expect(f.controller.getSnapshot().remote).toBe(remote);
  await f.controller.setIntent("camera", false);
  expect(f.controller.getSnapshot().remote).toBe(remote);
});

test("a capture withdrawn during batch allocation rolls back all sources before publishing survivors", async () => {
  const f = fixture();
  await f.controller.setIntent("microphone", true);
  await f.controller.setIntent("camera", true);
  const allocation = deferred<{ sessionId: string }>();
  const started = deferred<void>();
  f.signaling.createSession = mock(() => {
    started.resolve();
    return allocation.promise;
  });
  const publishing = f.controller.updateDemand({ microphone: true, camera: true, screen: false });
  await started.promise;
  const stopped = f.controller.setIntent("camera", false);
  allocation.resolve({ sessionId: "session-1" });
  await Promise.all([publishing, stopped]);
  await f.controller.updateDemand({ microphone: true, camera: true, screen: false });
  expect(f.signaling.addTracks).toHaveBeenCalledTimes(1);
  expect(f.signaling.addTracks).toHaveBeenCalledWith("session-1", {
    sessionDescription: { type: "offer", sdp: "local-offer" },
    tracks: [{ location: "local", mid: "2", source: "microphone" }],
  });
  expect(f.controller.getSnapshot().local.microphone.published).toBe(true);
  expect(f.controller.getSnapshot().local.camera.published).toBe(false);
});

test("an in-flight heartbeat cannot mark a newer receiver demand clean", async () => {
  const f = fixture();
  await f.controller.updateDemand(videoDemand);
  const publication: RemotePublication = { id: "remote", participantId: "other", source: "camera" };
  const heartbeat = deferred<{ closedPublications: [] }>();
  const started = deferred<void>();
  const original = f.signaling.setReceiverDemand;
  let first = true;
  f.signaling.setReceiverDemand = mock(async (demand) => {
    if (first) {
      first = false;
      started.resolve();
      return heartbeat.promise;
    }
    return original(demand);
  });
  const renewal = f.controller.heartbeat();
  await started.promise;
  const subscriptions = f.controller.setSubscriptions([publication], [publication]);
  heartbeat.resolve({ closedPublications: [] });
  await Promise.all([renewal, subscriptions]);
  expect(f.signaling.setReceiverDemand).toHaveBeenLastCalledWith([publication]);
  expect(f.controller.getSnapshot().remote).toHaveLength(1);
});

test("read-only video content hints do not prevent capture", async () => {
  const f = fixture();
  const track = new Track();
  Object.defineProperty(track, "contentHint", { value: "", writable: false });
  f.devices.getUserMedia.mockResolvedValueOnce(stream(track));
  await f.controller.setIntent("camera", true);
  await f.controller.updateDemand(videoDemand);
  expect(f.controller.getSnapshot().local.camera.track).toBe(track.asTrack());
  expect(f.controller.getSnapshot().local.camera.published).toBe(true);
});

test("idle receive disposal immediately restores outstanding demand without another peer", async () => {
  jest.useFakeTimers();
  const f = fixture();
  const publication: RemotePublication = { id: "remote", participantId: "other", source: "camera" };
  await f.controller.setSubscriptions([publication], [publication]);
  await f.controller.setSubscriptions([publication], []);
  const discarded = mock(f.signaling.discardSession);
  f.signaling.discardSession = discarded;
  const advertised = deferred<void>();
  f.signaling.setReceiverDemand = mock(async (demand) => {
    if (!demand.length) return { closedPublications: [] };
    // Discard clears server demand, so restoring it must be queued after discard.
    expect(discarded).toHaveBeenCalledWith("session-1");
    advertised.resolve();
    return { closedPublications: [] };
  });
  jest.advanceTimersByTime(15_000);
  await advertised.promise;
  await f.controller.updateDemand(noDemand);
  expect(f.signaling.setReceiverDemand).toHaveBeenCalledWith([publication]);
  expect(f.peers).toHaveLength(1);
  expect(f.peers[0]!.closed).toBe(true);
  expect(f.controller.getSnapshot().connection).toBe("idle");
  expect(f.controller.getSnapshot().remote).toHaveLength(0);
});

for (const direction of ["send", "receive"] as const) {
  test(`${direction} demand withdrawn during ICE refresh does not create a peer`, async () => {
    const f = fixture();
    const servers = deferred<RTCIceServer[]>();
    const started = deferred<void>();
    f.signaling.getIceServers = mock(() => {
      started.resolve();
      return servers.promise;
    });
    const publication: RemotePublication = {
      id: "remote",
      participantId: "other",
      source: "camera",
    };
    if (direction === "send") await f.controller.setIntent("camera", true);
    const connecting =
      direction === "send"
        ? f.controller.updateDemand(videoDemand)
        : f.controller.setSubscriptions([publication], [publication]);
    await started.promise;
    const withdrawn =
      direction === "send"
        ? f.controller.updateDemand(noDemand)
        : f.controller.setSubscriptions([], []);
    servers.resolve([{ urls: "turn:refreshed.test" }]);
    await Promise.all([connecting, withdrawn]);
    expect(f.peers).toHaveLength(0);
    expect(f.signaling.createSession).not.toHaveBeenCalled();
    expect(f.signaling.addTracks).not.toHaveBeenCalled();
    expect(f.controller.getSnapshot().connection).toBe("idle");
  });
}
