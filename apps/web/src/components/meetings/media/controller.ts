import type { DesktopMediaAPI } from "@substrate/contracts/desktop/media";

import { screenCaptureError } from "./errors";
import type {
  AudioEnergySample,
  MediaSource,
  MeetingMediaEnvironment,
  MeetingMediaSignaling,
  MeetingMediaState,
  MeetingTracks,
  ReceiverDemand,
  RemotePublication,
} from "./types";
import {
  mediaVideoConstraints,
  mediaScreenConstraints,
  mediaAudioConstraints,
  resolveMediaDeviceId,
  type MediaDevicePreferences,
} from "@/lib/device-preferences/media";
import { BehaviorSubject, Subscription, of } from "rxjs";

const sources: MediaSource[] = ["microphone", "camera", "screen"];
const iceRefreshAgeMs = 11 * 60 * 60_000;
/** The SDK retries rejected operations forever; Cloudflare's video-room invalidates a session after 15 s without an answer. */
const stallMs = 15_000;
const recoveryBaseMs = 1_000;
const recoveryMaxMs = 30_000;
/** Cloudflare's video-room makes at most three automatic attempts before it needs a user reconnect. */
const recoveryLimit = 3;
const recoveringMessage = "Meeting media connection lost. Reconnecting…";
function browserMediaEnvironment(): MeetingMediaEnvironment {
  const desktopWindow: Window & { readonly substrateMedia?: DesktopMediaAPI } = window;
  const bridge = desktopWindow.substrateMedia;
  return {
    devices: navigator.mediaDevices,
    beginScreenCapture: bridge ? () => bridge.beginScreenCapture() : undefined,
    getScreenCaptureFailure: bridge ? () => bridge.getScreenCaptureFailure() : undefined,
  };
}
function publicationKey(publication: ReceiverDemand) {
  return `${publication.participantId}:${publication.source}`;
}
interface Publication {
  origin: MediaStreamTrack;
  track: BehaviorSubject<MediaStreamTrack>;
  encodings: BehaviorSubject<RTCRtpEncodingParameters[]>;
  subscription: Subscription;
  id?: string;
  stallTimer?: ReturnType<typeof setTimeout>;
}
interface Reception {
  publication: RemotePublication;
  quality: BehaviorSubject<string>;
  subscription: Subscription;
  track?: MediaStreamTrack;
  stallTimer?: ReturnType<typeof setTimeout>;
}
/** Escalation for one remote publication: retry the reception, then replace the connection once, then stop. */
interface Stall {
  id: string;
  locator: string;
  stage: "retried" | "replaced" | "bad";
}
function locator(publication: RemotePublication) {
  return `${publication.media?.sessionId}:${publication.media?.trackName}`;
}
interface Connection {
  sdk: MeetingTracks;
  headers: Headers;
  subscriptions: Subscription;
  pc?: RTCPeerConnection;
  sessionId?: string;
  idleTimer?: ReturnType<typeof setTimeout>;
  /** The SDK captured ICE credentials that have since been renewed. */
  staleIce?: boolean;
  detachPeer?: () => void;
  /** Sending transceivers of withdrawn publications until the SDK negotiates their close. */
  closing: RTCRtpTransceiver[];
  closeTimer?: ReturnType<typeof setTimeout>;
}

/** Own capture and application demand. PartyTracks alone owns SDP and peer recovery. */
export class MeetingMediaController {
  private readonly listeners = new Set<() => void>();
  private state: MeetingMediaState = {
    local: {
      microphone: { intended: false, track: null, published: false },
      camera: { intended: false, track: null, published: false },
      screen: { intended: false, track: null, published: false },
    },
    remote: [],
    connection: "idle",
    error: null,
  };
  private readonly captures = { microphone: 0, camera: 0, screen: 0 };
  private readonly devices: Partial<Record<MediaSource, string>> = {};
  private readonly resolvedDevices: Partial<Record<MediaSource, string>> = {};
  private readonly pendingCaptures = new Set<MediaSource>();
  private deviceScan = 0;
  private noiseSuppression = true;
  private readonly deviceChanged = () => {
    void this.enumerateDevices().catch((error) => {
      if (!this.left)
        this.report(error instanceof Error ? error : new Error("Could not read media devices."));
    });
  };
  private demand: Record<MediaSource, boolean> = {
    microphone: false,
    camera: false,
    screen: false,
  };
  private receiverDemand: ReceiverDemand[] = [];
  private publications: RemotePublication[] = [];
  private demandVersion = 0;
  private demandDirty = true;
  private participantCount = 2;
  /** A wanted source waits for the SDK to finish an earlier negotiation. */
  private pushDeferred = false;
  private screenSharing = false;
  private screenPending = false;
  private left = false;
  private isLeft() {
    return this.left;
  }
  private connection?: Connection;
  private readonly publishing = new Map<MediaSource, Publication>();
  private readonly receiving = new Map<string, Reception>();
  private queue: Promise<void> = Promise.resolve();
  private generation = 0;
  private iceServers: RTCIceServer[] = [];
  private iceRefreshTimer?: ReturnType<typeof setTimeout>;
  private iceRefresh?: Promise<void>;
  private recoveryTimer?: ReturnType<typeof setTimeout>;
  private recoveryAttempts = 0;
  private recoveryFailed = false;
  private readonly stalls = new Map<string, Stall>();

  constructor(
    private transport?: MeetingMediaSignaling,
    private readonly environment: MeetingMediaEnvironment = browserMediaEnvironment(),
  ) {
    this.environment.devices.addEventListener("devicechange", this.deviceChanged);
  }
  getSnapshot = (): MeetingMediaState => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  private emit() {
    this.state = { ...this.state, local: { ...this.state.local } };
    for (const listener of this.listeners) listener();
  }
  private setLocal(source: MediaSource, patch: Partial<MeetingMediaState["local"][MediaSource]>) {
    this.state.local = { ...this.state.local, [source]: { ...this.state.local[source], ...patch } };
    this.emit();
  }
  attachSignaling(signaling: MeetingMediaSignaling, iceServers: RTCIceServer[]) {
    const connected = this.transport || this.connection;
    if (this.isLeft() || connected) throw new Error("Media is already connected or closed.");
    this.transport = signaling;
    this.iceServers = iceServers;
    this.scheduleIceRefresh();
    return this.schedule();
  }
  private scheduleIceRefresh(delay = iceRefreshAgeMs) {
    clearTimeout(this.iceRefreshTimer);
    if (
      this.isLeft() ||
      !this.transport?.getIceServers ||
      !this.iceServers.some((server) => server.username && server.credential)
    )
      return;
    this.iceRefreshTimer = setTimeout(() => {
      void this.refreshIce();
    }, delay);
  }
  private async refreshIce() {
    if (!this.transport?.getIceServers || this.isLeft()) return;
    if (this.iceRefresh) return this.iceRefresh;
    this.iceRefresh = (async () => {
      try {
        const servers = await this.transport!.getIceServers!();
        if (this.isLeft()) return;
        // Keep live media; only the next peer needs the new credentials.
        this.iceServers = servers;
        this.scheduleIceRefresh();
        const connection = this.connection;
        if (!connection) return;
        connection.staleIce = true;
        try {
          // Cloudflare TURN docs: refresh credentials during a session with setConfiguration().
          connection.pc?.setConfiguration({
            ...connection.pc.getConfiguration(),
            iceServers: servers,
          });
        } catch {
          /* The SDK may have closed this peer; its replacement is handled as stale. */
        }
      } catch {
        this.scheduleIceRefresh(60_000);
      }
    })();
    try {
      await this.iceRefresh;
    } finally {
      this.iceRefresh = undefined;
    }
  }
  async heartbeat() {
    if (this.isLeft() || !this.transport) return;
    const version = this.demandVersion;
    await this.transport.setReceiverDemand(
      this.receiverDemand.map(({ quality: _quality, ...demand }) => demand),
    );
    if (this.isLeft()) return;
    if (version === this.demandVersion) this.demandDirty = false;
  }
  async enumerateDevices() {
    const scan = ++this.deviceScan;
    const devices = await this.environment.devices.enumerateDevices();
    if (this.isLeft() || scan !== this.deviceScan) return devices;
    await Promise.all(
      (["microphone", "camera"] as const).map(async (source) => {
        if (!this.state.local[source].intended) return;
        const kind = source === "microphone" ? "audioinput" : "videoinput";
        const resolved = resolveMediaDeviceId(this.devices[source] ?? "", kind, devices);
        if (this.pendingCaptures.has(source) && resolved === this.resolvedDevices[source]) return;
        const track = this.state.local[source].track;
        const activeId = track?.getSettings().deviceId;
        const missing =
          activeId &&
          !devices.some((device) => device.kind === kind && device.deviceId === activeId);
        if (
          resolved !== this.resolvedDevices[source] ||
          missing ||
          (!track && !this.pendingCaptures.has(source))
        )
          await this.capture(source);
      }),
    );
    return devices;
  }
  async applyDevicePreferences(
    preferences: Pick<MediaDevicePreferences, "microphoneId" | "cameraId" | "noiseSuppression">,
  ) {
    const microphoneChanged =
      (this.devices.microphone ?? "") !== preferences.microphoneId ||
      this.noiseSuppression !== preferences.noiseSuppression;
    const cameraChanged = (this.devices.camera ?? "") !== preferences.cameraId;
    this.devices.microphone = preferences.microphoneId;
    this.devices.camera = preferences.cameraId;
    this.noiseSuppression = preferences.noiseSuppression;
    await Promise.all([
      microphoneChanged && this.state.local.microphone.intended && this.capture("microphone"),
      cameraChanged && this.state.local.camera.intended && this.capture("camera"),
    ]);
  }
  async setDevice(source: "microphone" | "camera", deviceId: string) {
    const changed = (this.devices[source] ?? "") !== deviceId;
    this.devices[source] = deviceId;
    if (changed && this.state.local[source].intended) await this.capture(source);
  }
  setParticipantCount(count: number) {
    this.participantCount = Math.max(1, count);
    this.updateCameraEncoding();
  }
  setScreenSharing(active: boolean) {
    this.screenSharing = active;
    this.updateCameraEncoding();
  }
  private encoding(source: MediaSource): RTCRtpEncodingParameters[] {
    if (source === "microphone") return [{ maxBitrate: 32_000 }];
    if (source === "screen") return [{ maxBitrate: 1_500_000, maxFramerate: 15 }];
    let high: RTCRtpEncodingParameters;
    if (this.screenSharing || this.participantCount > 9)
      high = { maxBitrate: 150_000, maxFramerate: 15, scaleResolutionDownBy: 4 };
    else if (this.participantCount <= 2)
      high = { maxBitrate: 900_000, maxFramerate: 24, scaleResolutionDownBy: 1 };
    else if (this.participantCount <= 4)
      high = { maxBitrate: 550_000, maxFramerate: 24, scaleResolutionDownBy: 1.5 };
    else high = { maxBitrate: 300_000, maxFramerate: 15, scaleResolutionDownBy: 2 };
    return [
      { rid: "l", maxBitrate: 150_000, maxFramerate: 15, scaleResolutionDownBy: 4, active: true },
      { rid: "h", ...high, active: !this.screenSharing && this.participantCount <= 9 },
    ];
  }
  private updateCameraEncoding() {
    this.publishing.get("camera")?.encodings.next(this.encoding("camera"));
  }
  async setIntent(source: "microphone" | "camera", enabled: boolean) {
    if (this.isLeft()) return;
    this.setLocal(source, { intended: enabled });
    if (enabled) await this.capture(source);
    else {
      this.stopCapture(source);
      await this.schedule();
    }
  }
  /** Invoke only from a user gesture. Never reopen a picker during SDK recovery. */
  async startScreenShare() {
    if (this.isLeft() || this.screenPending) return;
    this.screenPending = true;
    const revision = ++this.captures.screen;
    try {
      if (this.environment.beginScreenCapture) {
        const started = await this.environment.beginScreenCapture();
        if (this.isLeft() || revision !== this.captures.screen) return;
        if (!started) throw screenCaptureError("busy");
      }
      let stream: MediaStream;
      try {
        stream = await this.environment.devices.getDisplayMedia({
          video: mediaScreenConstraints(),
          audio: false,
        });
      } catch (error) {
        if (this.isLeft() || revision !== this.captures.screen) return;
        const failure = await this.environment.getScreenCaptureFailure?.();
        if (this.isLeft() || revision !== this.captures.screen || failure === "cancelled") return;
        throw failure ? screenCaptureError(failure) : error;
      }
      if (this.isLeft() || revision !== this.captures.screen) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      this.installCapture("screen", stream);
      await this.schedule();
    } finally {
      this.screenPending = false;
    }
  }
  async stopScreenShare() {
    this.setLocal("screen", { intended: false });
    this.stopCapture("screen");
    await this.schedule();
  }
  updateDemand(demand: Record<MediaSource, boolean>) {
    if (sources.every((source) => this.demand[source] === demand[source])) return this.queue;
    this.demand = { ...demand };
    for (const source of sources) if (!demand[source]) this.detach(source);
    return this.schedule();
  }
  setSubscriptions(demand: ReceiverDemand[], publications: RemotePublication[]) {
    const key = (items: ReceiverDemand[]) => items.map(publicationKey).sort().join("|");
    if (key(demand) !== key(this.receiverDemand)) {
      this.demandDirty = true;
      ++this.demandVersion;
    }
    this.receiverDemand = [...demand];
    this.publications = [...publications];
    for (const [key, slot] of this.receiving) {
      if (!this.wantsPublication(slot.publication)) this.removeReception(key, slot);
      else {
        const quality = this.wantedQuality(slot.publication);
        if (slot.quality.value !== quality) slot.quality.next(quality);
      }
    }
    return this.schedule();
  }
  private async capture(source: "microphone" | "camera") {
    if (this.isLeft()) return;
    ++this.deviceScan;
    const revision = ++this.captures[source];
    this.pendingCaptures.add(source);
    try {
      const devices = await this.environment.devices.enumerateDevices();
      if (this.isLeft() || revision !== this.captures[source]) return;
      const kind = source === "microphone" ? "audioinput" : "videoinput";
      const deviceId = resolveMediaDeviceId(this.devices[source] ?? "", kind, devices);
      this.resolvedDevices[source] = deviceId;
      const acquire = (id: string) =>
        this.environment.devices.getUserMedia({
          audio: source === "microphone" ? mediaAudioConstraints(id, this.noiseSuppression) : false,
          video: source === "camera" ? mediaVideoConstraints(id) : false,
        });
      let stream: MediaStream;
      try {
        stream = await acquire(deviceId);
      } catch (error) {
        if (this.isLeft() || revision !== this.captures[source]) return;
        if (
          !deviceId ||
          !(error instanceof DOMException) ||
          (error.name !== "NotFoundError" && error.name !== "OverconstrainedError")
        )
          throw error;
        this.resolvedDevices[source] = "";
        stream = await acquire("");
      }
      if (
        this.isLeft() ||
        revision !== this.captures[source] ||
        !this.state.local[source].intended
      ) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      this.installCapture(source, stream);
      await this.schedule();
    } finally {
      if (revision === this.captures[source]) this.pendingCaptures.delete(source);
    }
  }
  private installCapture(source: MediaSource, stream: MediaStream) {
    const track = stream
      .getTracks()
      .find((track) => track.kind === (source === "microphone" ? "audio" : "video"));
    for (const item of stream.getTracks()) if (item !== track) item.stop();
    if (!track) throw new Error("Capture returned no media track.");
    if (track.kind === "video" && "contentHint" in track) {
      try {
        track.contentHint = source === "screen" ? "detail" : "motion";
      } catch {
        /* Some native capture tracks have read-only content hints. */
      }
    }
    const old = this.state.local[source].track;
    this.setLocal(source, { intended: true, track, published: this.state.local[source].published });
    old?.stop();
    track.addEventListener("ended", () => {
      if (this.state.local[source].track !== track) return;
      if (source !== "screen" && this.state.local[source].intended && !this.left) {
        this.detach(source);
        this.setLocal(source, { track: null, published: false });
        void this.capture(source).catch(() => undefined);
        return;
      }
      this.setLocal(source, { intended: false });
      this.stopCapture(source);
      void this.schedule();
    });
    track.addEventListener("mute", () => {
      if (this.state.local[source].track !== track) return;
      this.detach(source);
      void this.schedule();
    });
    track.addEventListener("unmute", () => {
      if (this.state.local[source].track === track) void this.schedule();
    });
  }
  private stopCapture(source: MediaSource) {
    ++this.captures[source];
    this.pendingCaptures.delete(source);
    this.detach(source);
    this.state.local[source].track?.stop();
    this.setLocal(source, { track: null, published: false });
  }
  private detach(source: MediaSource) {
    const slot = this.publishing.get(source);
    if (!slot) return;
    this.stopClosing(
      (transceiver) =>
        transceiver.sender.track === slot.track.value || transceiver.sender.track === slot.origin,
    );
    this.publishing.delete(source);
    slot.subscription.unsubscribe();
    slot.track.complete();
    slot.encodings.complete();
    clearTimeout(slot.stallTimer);
    this.setLocal(source, { published: false });
    this.replaceUnclosed();
  }
  /**
   * The SDK batches closes but stops only the first transceiver of a batch. A closed source that
   * still sends in the offer makes the server retire the session, so stop each one here and wait
   * until negotiation removes it. The SDK closes only negotiated tracks, and only while connected.
   */
  private stopClosing(matches: (transceiver: RTCRtpTransceiver) => boolean) {
    const connection = this.connection;
    if (connection?.pc?.connectionState !== "connected") return;
    const closing = connection.pc
      .getTransceivers()
      .filter(
        (transceiver) =>
          transceiver.currentDirection &&
          transceiver.currentDirection !== "stopped" &&
          matches(transceiver),
      );
    for (const transceiver of closing) transceiver.stop();
    connection.closing.push(...closing);
    if (closing.length) this.watchClose(connection);
  }
  /** The SDK sends closes only while connected; replace the session so the server retires what it holds. */
  private replaceUnclosed() {
    const connection = this.connection;
    if (connection?.pc && connection.pc.connectionState !== "connected")
      this.recover(connection, this.recoveryAttempts > 0);
  }
  private wantsSource(source: MediaSource) {
    const local = this.state.local[source];
    return (
      local.intended &&
      local.track?.readyState === "live" &&
      !local.track.muted &&
      this.demand[source]
    );
  }
  private wantsPublication(publication: RemotePublication) {
    return (
      this.publications.some((item) => item.id === publication.id) &&
      this.receiverDemand.some((item) => publicationKey(item) === publicationKey(publication))
    );
  }
  private wantedQuality(publication: RemotePublication) {
    return this.receiverDemand.find((item) => publicationKey(item) === publicationKey(publication))
      ?.quality === "low"
      ? "l"
      : "h";
  }
  private removeReception(key: string, slot: Reception) {
    this.receiving.delete(key);
    clearTimeout(slot.stallTimer);
    const track = slot.track;
    if (track) {
      this.stopClosing((transceiver) => transceiver.receiver.track === track);
      track.enabled = false;
    }
    slot.subscription.unsubscribe();
    slot.quality.complete();
    this.state.remote = this.state.remote.filter(
      (item) => item.publication.id !== slot.publication.id,
    );
    this.emit();
    this.replaceUnclosed();
  }
  private newConnection(): Connection {
    const headers = new Headers();
    const connection: Connection = {
      headers,
      sdk: this.transport!.createTracks(this.iceServers, headers),
      subscriptions: new Subscription(),
      closing: [],
    };
    this.connection = connection;
    // The SDK emits this before it reads request headers, after assigning native MIDs.
    connection.sdk.history.addEventListener("logentry", this.updateSourceHeaders);
    connection.subscriptions.add(() =>
      connection.sdk.history.removeEventListener("logentry", this.updateSourceHeaders),
    );
    connection.subscriptions.add(
      connection.sdk.session$.subscribe({
        next: ({ peerConnection: pc, sessionId }) => {
          if (this.left || this.connection !== connection) return;
          if (!sessionId) {
            // The SDK reads the id without a status check; an error body leaves it undefined.
            void Promise.resolve().then(() => this.recover(connection));
            return;
          }
          if (connection.pc && connection.staleIce) {
            // The SDK rebuilt its peer with the ICE servers it captured at construction; use fresh ones.
            connection.sessionId = sessionId;
            void Promise.resolve().then(() => this.recover(connection, false));
            return;
          }
          connection.detachPeer?.();
          connection.pc = pc;
          connection.sessionId = sessionId;
          connection.closing = [];
          clearTimeout(connection.closeTimer);
          connection.closeTimer = undefined;
          for (const [source, slot] of this.publishing) {
            slot.id = undefined;
            this.watchPublication(connection, source, slot);
          }
          for (const source of sources) this.setLocal(source, { published: false });
          this.state.remote = [];
          this.emit();
          const changed = () => {
            if (this.connection === connection && !this.left) this.updateConnectionState();
          };
          // Start any source that waited for a close to be negotiated.
          const negotiated = () => {
            if (this.connection !== connection || this.left || !connection.closing.length) return;
            if (!this.closingPending(connection)) this.startDeferredPush();
          };
          pc.addEventListener("connectionstatechange", changed);
          pc.addEventListener("signalingstatechange", negotiated);
          connection.detachPeer = () => {
            pc.removeEventListener("connectionstatechange", changed);
            pc.removeEventListener("signalingstatechange", negotiated);
          };
          this.updateConnectionState();
        },
        error: () =>
          this.report(new Error("Meeting media connection lost. Reconnect to try again.")),
      }),
    );
    return connection;
  }
  private updateConnectionState() {
    if (this.left) return;
    const active = this.connection ? [this.connection] : [];
    const failed = active.some((connection) => connection.pc?.connectionState === "failed");
    // A bad publication is judged only against media that proves the connection works.
    const flowing = this.flowing();
    const connection = this.connection;
    for (const [key, slot] of this.receiving) {
      if (slot.track || this.stallStage(slot.publication) !== "bad") continue;
      if (flowing) {
        clearTimeout(slot.stallTimer);
        slot.stallTimer = undefined;
      } else if (connection && !slot.stallTimer) this.watchReception(connection, key, slot);
    }
    const ready =
      [...this.publishing.values()].every((slot) => slot.id) &&
      [...this.receiving.values()].every(
        (slot) => slot.track || (flowing && this.stallStage(slot.publication) === "bad"),
      );
    if (failed || this.recoveryFailed) this.state.connection = "error";
    else if (active.length === 0)
      this.state.connection = this.recoveryTimer ? "connecting" : "idle";
    else if (ready && active.every((connection) => connection.pc?.connectionState === "connected"))
      this.state.connection = "connected";
    else this.state.connection = "connecting";
    if (this.state.connection === "connected") {
      this.state.error = null;
      if (this.publishing.size || this.receiving.size) this.recoveryAttempts = 0;
    }
    if (this.state.connection === "idle" && this.state.error === recoveringMessage)
      this.state.error = null;
    this.emit();
  }
  private watchPublication(connection: Connection, source: MediaSource, slot: Publication) {
    clearTimeout(slot.stallTimer);
    slot.stallTimer = setTimeout(() => {
      // A local publication that never gets an answer means the connection is broken.
      if (this.connection === connection && this.publishing.get(source) === slot)
        this.recover(connection);
    }, stallMs);
  }
  private startDeferredPush() {
    if (this.pushDeferred) void this.schedule();
  }
  /** Negotiation stops a closed transceiver, and the browser then drops it from the peer. */
  private closingPending(connection: Connection) {
    const live = connection.pc?.getTransceivers() ?? [];
    connection.closing = connection.closing.filter(
      (transceiver) => transceiver.currentDirection !== "stopped" && live.includes(transceiver),
    );
    if (!connection.closing.length) {
      clearTimeout(connection.closeTimer);
      connection.closeTimer = undefined;
    }
    return connection.closing.length > 0;
  }
  private watchClose(connection: Connection) {
    if (connection.closeTimer) return;
    connection.closeTimer = setTimeout(() => {
      connection.closeTimer = undefined;
      // A close that never gets an answer means the connection is broken.
      if (this.connection === connection && this.closingPending(connection))
        this.recover(connection);
    }, stallMs);
  }
  private flowing() {
    return (
      [...this.publishing.values()].some((slot) => slot.id) ||
      [...this.receiving.values()].some((slot) => slot.track)
    );
  }
  private watchReception(connection: Connection, key: string, slot: Reception) {
    clearTimeout(slot.stallTimer);
    slot.stallTimer = setTimeout(() => {
      slot.stallTimer = undefined;
      this.receptionStalled(connection, key, slot);
    }, stallMs);
  }
  private stallStage(publication: RemotePublication) {
    const key = publicationKey(publication);
    const stall = this.stalls.get(key);
    if (stall && (stall.id !== publication.id || stall.locator !== locator(publication)))
      this.stalls.delete(key);
    return this.stalls.get(key)?.stage;
  }
  private markStall(publication: RemotePublication, stage: Stall["stage"]) {
    this.stalls.set(publicationKey(publication), {
      id: publication.id,
      locator: locator(publication),
      stage,
    });
  }
  /** Cloudflare's error codes say to retry a failed subscription by itself; Orange Meets treats a dead pulled track per track. */
  private receptionStalled(connection: Connection, key: string, slot: Reception) {
    if (this.left || this.connection !== connection || this.receiving.get(key) !== slot) return;
    if (!this.flowing()) {
      // Nothing proves the connection works, so whatever the stage, the connection is at fault.
      this.recover(connection);
      return;
    }
    const stage = this.stallStage(slot.publication);
    if (stage === "bad") return;
    if (stage === "replaced") {
      // It also stalled on a fresh, working connection: the publication is at fault. The SDK keeps retrying it.
      this.markStall(slot.publication, "bad");
      this.updateConnectionState();
      return;
    }
    if (stage === "retried") {
      // A retired session fails new operations while old slots still look ready.
      this.markStall(slot.publication, "replaced");
      this.recover(connection, false);
      return;
    }
    this.markStall(slot.publication, "retried");
    this.removeReception(key, slot);
    void this.schedule();
  }
  /** Replace a connection the SDK will not replace itself; local capture survives. */
  private recover(connection: Connection, penalty = true) {
    if (this.left || this.connection !== connection) return;
    this.reset();
    if (penalty && this.recoveryAttempts >= recoveryLimit) {
      this.recoveryFailed = true;
      this.report(new Error("Meeting media connection lost. Reconnect to try again."));
      return;
    }
    const delay = penalty
      ? Math.min(recoveryBaseMs * 2 ** this.recoveryAttempts++, recoveryMaxMs)
      : 0;
    if (penalty) this.state.error = recoveringMessage;
    this.recoveryTimer = setTimeout(() => {
      this.recoveryTimer = undefined;
      void this.schedule();
    }, delay);
    this.updateConnectionState();
  }
  private report(error: Error) {
    this.state.connection = "error";
    this.state.error = error.message;
    this.emit();
  }
  private reset() {
    const connection = this.connection;
    this.connection = undefined;
    clearTimeout(this.recoveryTimer);
    this.recoveryTimer = undefined;
    for (const slot of this.publishing.values()) {
      clearTimeout(slot.stallTimer);
      slot.subscription.unsubscribe();
      slot.track.complete();
      slot.encodings.complete();
    }
    this.publishing.clear();
    for (const source of sources) this.setLocal(source, { published: false });
    for (const [key, slot] of this.receiving) this.removeReception(key, slot);
    if (!connection) return;
    clearTimeout(connection.idleTimer);
    clearTimeout(connection.closeTimer);
    connection.detachPeer?.();
    connection.subscriptions.unsubscribe();
    if (connection.sessionId)
      void this.transport?.discardSession(connection.sessionId).catch(() => undefined);
  }
  private idle() {
    const connection = this.connection;
    if (!connection) return;
    const count = this.publishing.size + this.receiving.size;
    if (count) {
      clearTimeout(connection.idleTimer);
      connection.idleTimer = undefined;
    } else if (!connection.idleTimer) {
      connection.idleTimer = setTimeout(() => {
        if (this.connection !== connection) return;
        this.reset();
        this.updateConnectionState();
      }, 15_000);
    }
  }
  private schedule(): Promise<void> {
    const generation = this.generation;
    const scheduled = this.queue
      .then(async () => {
        if (this.isLeft() || !this.transport || generation !== this.generation) return;
        if (this.demandDirty) await this.heartbeat();
        if (this.isLeft() || generation !== this.generation) return;
        this.reconcile();
      })
      .catch((error) => {
        if (!this.left && generation === this.generation)
          this.report(
            error instanceof Error ? error : new Error("Could not update meeting demand."),
          );
      });
    this.queue = scheduled;
    return scheduled;
  }
  private reconcile() {
    // The SDK adds a sending transceiver when a push starts but creates the offer later. An
    // unanswered push or close would offer a newer source without naming it, and the server
    // would retire the session. A transceiver added while a pull applies the SFU's offer gets
    // header extension ids that collide with it, and the browser rejects every later offer.
    // Push sources together, and start a later one only after earlier pushes are answered,
    // earlier closes are negotiated and new pulls have their tracks. A pull that already
    // stalled does not hold publishing back.
    let unanswered =
      [...this.publishing.values()].some((slot) => !slot.id) ||
      (!!this.connection && this.closingPending(this.connection)) ||
      [...this.receiving.values()].some(
        (slot) => !slot.track && !this.stallStage(slot.publication),
      );
    this.pushDeferred = false;
    for (const source of sources) {
      if (!this.wantsSource(source)) {
        this.detach(source);
        unanswered ||= !!this.connection?.closing.length;
        continue;
      }
      const track = this.state.local[source].track!;
      const current = this.publishing.get(source);
      if (current) {
        if (current.track.value !== track) {
          this.updateSourceHeaders();
          current.track.next(track);
        }
        continue;
      }
      if (this.recoveryTimer || this.recoveryFailed) continue;
      if (unanswered) {
        this.pushDeferred = true;
        continue;
      }
      const connection = this.connection ?? this.newConnection();
      const slot: Publication = {
        origin: track,
        track: new BehaviorSubject(track),
        encodings: new BehaviorSubject(this.encoding(source)),
        subscription: new Subscription(),
      };
      this.publishing.set(source, slot);
      this.watchPublication(connection, source, slot);
      this.updateSourceHeaders();
      slot.subscription.add(
        connection.sdk.push(slot.track, { sendEncodings$: slot.encodings }).subscribe({
          next: (metadata) => {
            if (this.left || this.connection !== connection || this.publishing.get(source) !== slot)
              return;
            clearTimeout(slot.stallTimer);
            slot.id = metadata.trackName;
            this.setLocal(source, { published: true });
            this.updateConnectionState();
            this.startDeferredPush();
          },
          error: () => this.report(new Error("Could not publish meeting media.")),
        }),
      );
    }
    for (const [key, slot] of this.receiving)
      if (!this.wantsPublication(slot.publication)) this.removeReception(key, slot);
    for (const publication of this.publications) {
      const key = publicationKey(publication);
      if (!this.wantsPublication(publication) || this.receiving.has(key) || !publication.media)
        continue;
      if (this.recoveryTimer || this.recoveryFailed) continue;
      const connection = this.connection ?? this.newConnection();
      const slot: Reception = {
        publication,
        quality: new BehaviorSubject(this.wantedQuality(publication)),
        subscription: new Subscription(),
      };
      this.receiving.set(key, slot);
      if (this.stallStage(publication) !== "bad") this.watchReception(connection, key, slot);
      slot.subscription.add(
        connection.sdk
          .pull(
            of(publication.media),
            publication.source === "camera"
              ? { simulcast: { preferredRid$: slot.quality } }
              : undefined,
          )
          .subscribe({
            next: (track) => {
              if (this.left || this.connection !== connection || this.receiving.get(key) !== slot) {
                track.enabled = false;
                return;
              }
              clearTimeout(slot.stallTimer);
              this.stalls.delete(key);
              slot.track = track;
              track.enabled = true;
              this.state.remote = [
                ...this.state.remote.filter((item) => item.publication.id !== publication.id),
                { publication, track },
              ];
              this.updateConnectionState();
              this.startDeferredPush();
            },
            error: () => this.report(new Error("Could not receive meeting media.")),
          }),
      );
    }
    this.idle();
    this.updateConnectionState();
  }
  private updateSourceHeaders = () => {
    if (!this.connection) return;
    const kinds = { microphone: "audio", camera: "video", screen: "screen" } as const;
    const entries = (this.connection.pc?.getTransceivers() ?? []).flatMap((transceiver) => {
      if (transceiver.direction === "stopped") return [];
      const source = sources.find((source) => {
        const slot = this.publishing.get(source);
        return (
          slot &&
          (transceiver.sender.track === slot.track.value ||
            transceiver.sender.track === slot.origin)
        );
      });
      return source && transceiver.mid ? [[transceiver.mid, kinds[source]]] : [];
    });
    this.connection.headers.set(
      "x-substrate-media-sources",
      JSON.stringify(Object.fromEntries(entries)),
    );
  };
  async reconnect() {
    if (this.left) return;
    ++this.generation;
    this.queue = Promise.resolve();
    this.reset();
    this.recoveryAttempts = 0;
    this.recoveryFailed = false;
    this.stalls.clear();
    this.demandDirty = true;
    ++this.demandVersion;
    await this.schedule();
  }
  async sampleAudioEnergy(): Promise<AudioEnergySample[]> {
    const samples = await Promise.all(
      (["send", "receive"] as const).map(async (direction) => {
        const connection = this.connection;
        if (!connection?.pc || this.isLeft()) return [];
        try {
          const report = await connection.pc.getStats();
          if (this.isLeft() || this.connection !== connection) return [];
          const entries: AudioEnergySample[] = [];
          report.forEach(
            (stat: {
              id: string;
              type: string;
              kind?: string;
              totalAudioEnergy?: number;
              totalSamplesDuration?: number;
            }) => {
              if (
                stat.type !== (direction === "receive" ? "inbound-rtp" : "media-source") ||
                stat.kind !== "audio"
              )
                return;
              if (stat.totalAudioEnergy === undefined || stat.totalSamplesDuration === undefined)
                return;
              if (
                !Number.isFinite(stat.totalAudioEnergy) ||
                !Number.isFinite(stat.totalSamplesDuration)
              )
                return;
              entries.push({
                id: `${direction}:${stat.id}`,
                energy: stat.totalAudioEnergy,
                duration: stat.totalSamplesDuration,
              });
            },
          );
          return entries;
        } catch {
          return [];
        }
      }),
    );
    return samples.flat();
  }
  async leave() {
    if (this.left) return;
    this.left = true;
    ++this.generation;
    ++this.deviceScan;
    clearTimeout(this.iceRefreshTimer);
    this.environment.devices.removeEventListener("devicechange", this.deviceChanged);
    this.reset();
    for (const source of sources) {
      this.setLocal(source, { intended: false });
      this.stopCapture(source);
    }
    this.state.connection = "left";
    this.emit();
    await this.transport?.setReceiverDemand([]).catch(() => undefined);
  }
}
