import type { DesktopMediaAPI } from "@substrate/contracts/desktop/media-ipc";

import { screenCaptureError } from "./errors";
import { createMeetingFallback, type MeetingFallback } from "./fallback";
import { normalizeOfferExtensions } from "./offer";
import { MeetingMediaStats, type MediaStatsBinding } from "./stats";
import type {
  AudioEnergySample,
  MediaRecoveryEvent,
  MediaRecoveryReason,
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
/** Media that flows this long on a connected transport proves earlier failures are over. */
const healthyMs = 30_000;
/** Cloudflare collects a track without incoming packets after 30 s; a glitch ends before that. */
const captureGraceMs = 20_000;
/** A replaced remote track keeps its last frame this long while its replacement arrives. */
const staleMs = 10_000;
const demandRetryBaseMs = 1_000;
const demandRetryMaxMs = 15_000;
const recoveryEventLimit = 20;
const recoveryLogPrefix = "[meeting-media]";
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
  track: BehaviorSubject<MediaStreamTrack>;
  encodings: BehaviorSubject<RTCRtpEncodingParameters[]>;
  subscription: Subscription;
  id?: string;
  stallTimer?: ReturnType<typeof setTimeout>;
  fallback?: MeetingFallback;
  transceiver?: RTCRtpTransceiver;
  identities: Set<MediaStreamTrack>;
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
  /** Transceivers until the SDK negotiates their close. */
  closing: RTCRtpTransceiver[];
  closeTimer?: ReturnType<typeof setTimeout>;
  /** The first operation was issued; later new operations wait for a connected transport. */
  started?: boolean;
  /** A peer of this connection reached `connected`. */
  connected?: boolean;
  /** Bounds the wait for a connected transport. */
  connectTimer?: ReturnType<typeof setTimeout>;
  /** Withdrawn receptions whose close waits for a stable peer and a safe transport tag. */
  deferredReceptions: Map<string, Reception>;
  stats: MeetingMediaStats;
  statsRead?: Promise<AudioEnergySample[]>;
}
function closable(pc: RTCPeerConnection | undefined) {
  // The SDK sends a close only while connected, and a negotiated close needs no open exchange.
  return pc?.connectionState === "connected" && pc.signalingState === "stable";
}
function transportTag(pc: RTCPeerConnection | undefined, transceiver?: RTCRtpTransceiver) {
  if (!pc || !transceiver?.mid) return false;
  const description = pc.localDescription ?? pc.remoteDescription;
  const tag = description?.sdp.match(/^a=group:BUNDLE\s+(\S+)/m)?.[1];
  return tag === transceiver.mid;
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
  /** A transport that worked is being recovered or replaced. */
  private recovering = false;
  private healthTimer?: ReturnType<typeof setTimeout>;
  private readonly stalls = new Map<string, Stall>();
  /** Established publications kept through a capture glitch. */
  private readonly captureGrace = new Map<MediaSource, ReturnType<typeof setTimeout>>();
  private readonly staleTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private demandFailures = 0;
  /** The sending list last queued for the server. */
  private sentTracks = "";
  private reportedSources = "";
  private demandRetryTimer?: ReturnType<typeof setTimeout>;
  private readonly recoveryEvents: MediaRecoveryEvent[] = [];

  constructor(
    private transport?: MeetingMediaSignaling,
    private readonly environment: MeetingMediaEnvironment = browserMediaEnvironment(),
  ) {
    this.environment.devices.addEventListener("devicechange", this.deviceChanged);
  }
  getSnapshot = (): MeetingMediaState => this.state;
  /** Why connections were replaced, newest last. */
  getRecoveryEvents = (): MediaRecoveryEvent[] => [...this.recoveryEvents];
  private record(reason: MediaRecoveryReason, pc = this.connection?.pc) {
    const event: MediaRecoveryEvent = {
      at: Date.now(),
      reason,
      connectionState: pc?.connectionState,
      iceConnectionState: pc?.iceConnectionState,
    };
    this.recoveryEvents.push(event);
    if (this.recoveryEvents.length > recoveryEventLimit) this.recoveryEvents.shift();
    console.info(recoveryLogPrefix, event);
  }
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
    const sources = this.sourceState();
    await this.transport.setReceiverDemand(
      this.receiverDemand.map(({ quality: _quality, ...demand }) => demand),
      this.sendingTracks(),
      sources,
    );
    if (this.isLeft()) return;
    this.reportedSources = JSON.stringify(sources);
    if (version === this.demandVersion) this.demandDirty = false;
  }
  private sourceState() {
    return {
      microphone: this.state.local.microphone.intended && this.usableCapture("microphone"),
      camera: this.state.local.camera.intended && this.usableCapture("camera"),
      screen: this.state.local.screen.intended && this.usableCapture("screen"),
    };
  }
  /** Track names of this connection's publications that the SDK saw sending. */
  private sendingTracks() {
    return [...this.publishing.values()].flatMap((slot) => (slot.id ? [slot.id] : []));
  }
  /** Marks the demand dirty when the sending list changed. Returns whether it changed. */
  private noteSending() {
    const tracks = this.sendingTracks().join("|");
    if (tracks === this.sentTracks) return false;
    this.sentTracks = tracks;
    this.demandDirty = true;
    ++this.demandVersion;
    return true;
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
    if (source === "microphone") return [{ maxBitrate: 32_000, priority: "high" }];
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
    const slot = this.publishing.get("camera");
    if (!slot) return;
    const encodings = this.encoding("camera");
    if (JSON.stringify(slot.encodings.value) !== JSON.stringify(encodings))
      slot.encodings.next(encodings);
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
    for (const source of sources) if (!demand[source]) this.pausePublication(source);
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
    for (const [key, stall] of this.stalls)
      if (
        !publications.some(
          (publication) =>
            publicationKey(publication) === key &&
            publication.id === stall.id &&
            locator(publication) === stall.locator,
        )
      )
        this.stalls.delete(key);
    this.state.remote = this.state.remote.map((entry) => {
      const publication = publications.find((item) => item.id === entry.publication.id);
      if (!publication) return entry;
      entry.track.enabled = publication.enabled !== false;
      return { ...entry, publication };
    });
    for (const [key, slot] of this.receiving) {
      if (!this.wantsPublication(slot.publication)) this.removeReception(key, slot);
      else {
        slot.publication =
          publications.find((item) => item.id === slot.publication.id) ?? slot.publication;
        const quality = this.wantedQuality(slot.publication);
        if (slot.quality.value !== quality) slot.quality.next(quality);
      }
    }
    // A participant who left or stopped this source has nothing to wait for.
    for (const entry of this.state.remote) {
      const key = publicationKey(entry.publication);
      if (entry.stale && !this.wantsKey(key)) this.dropRemote(key);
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
    if (!track.muted) this.endGrace(source);
    track.addEventListener("ended", () => {
      if (this.state.local[source].track !== track) return;
      if (source !== "screen" && this.state.local[source].intended && !this.left) {
        // The new capture replaces the track on the same publication.
        if (!this.startGrace(source)) this.pausePublication(source);
        this.setLocal(source, { track: null });
        void this.capture(source).catch(() => undefined);
        return;
      }
      this.setLocal(source, { intended: false });
      this.stopCapture(source);
      void this.schedule();
    });
    track.addEventListener("mute", () => {
      if (this.state.local[source].track !== track) return;
      if (this.startGrace(source)) return;
      this.pausePublication(source);
      void this.schedule();
    });
    track.addEventListener("unmute", () => {
      if (this.state.local[source].track !== track) return;
      this.endGrace(source);
      void this.schedule();
    });
  }
  private usableCapture(source: MediaSource) {
    const track = this.state.local[source].track;
    return track?.readyState === "live" && !track.muted;
  }
  /** Keeps an established publication through a capture glitch. Returns false when there is none. */
  private startGrace(source: MediaSource) {
    if (!this.publishing.get(source)?.id) return false;
    if (this.captureGrace.has(source)) return true;
    this.captureGrace.set(
      source,
      setTimeout(() => {
        this.captureGrace.delete(source);
        if (this.left || this.usableCapture(source)) return;
        this.pausePublication(source);
        void this.schedule();
      }, captureGraceMs),
    );
    return true;
  }
  private endGrace(source: MediaSource) {
    clearTimeout(this.captureGrace.get(source));
    this.captureGrace.delete(source);
  }
  private stopCapture(source: MediaSource) {
    ++this.captures[source];
    this.pendingCaptures.delete(source);
    const track = this.state.local[source].track;
    if (track) track.enabled = false;
    try {
      if (!this.left) this.pausePublication(source);
    } finally {
      track?.stop();
      this.setLocal(source, { track: null });
    }
  }
  private pausePublication(source: MediaSource) {
    const slot = this.publishing.get(source);
    if (!slot) return;
    this.endGrace(source);
    slot.fallback ??= (this.environment.createFallback ?? createMeetingFallback)(source);
    this.replaceSource(slot, slot.fallback.track);
  }
  private replaceSource(slot: Publication, track: MediaStreamTrack) {
    if (slot.track.value === track) return;
    if (!slot.transceiver) slot.identities.add(track);
    slot.track.next(track);
    this.updateSourceHeaders();
  }
  private releaseReception(slot: Reception) {
    clearTimeout(slot.stallTimer);
    const track = slot.track;
    if (track) {
      this.stopClosing((transceiver) => transceiver.receiver.track === track);
      this.retire(track);
    }
    slot.subscription.unsubscribe();
    slot.quality.complete();
  }
  private reviveReception(key: string, publication: RemotePublication) {
    const connection = this.connection;
    const slot = connection?.deferredReceptions.get(key);
    if (!connection || !slot) return false;
    if (
      slot.publication.id !== publication.id ||
      locator(slot.publication) !== locator(publication)
    )
      return false;
    connection.deferredReceptions.delete(key);
    slot.publication = publication;
    this.receiving.set(key, slot);
    const quality = this.wantedQuality(publication);
    if (slot.quality.value !== quality) slot.quality.next(quality);
    if (slot.track) {
      slot.track.enabled = publication.enabled;
      this.showRemote(key, slot.publication, slot.track);
    } else this.watchReception(connection, key, slot);
    return true;
  }
  /** Sends deferred closes once the peer can negotiate them. */
  private flushDeferred(connection: Connection) {
    if (!closable(connection.pc)) return;
    const receptions = [...connection.deferredReceptions.values()];
    connection.deferredReceptions.clear();
    for (const slot of receptions) {
      const transceiver = connection.pc
        ?.getTransceivers()
        .find((item) => item.receiver.track === slot.track);
      if (transportTag(connection.pc, transceiver))
        connection.deferredReceptions.set(publicationKey(slot.publication), slot);
      else this.releaseReception(slot);
    }
  }
  /** A discarded session takes its tracks with it, so deferred closes have nothing to close. */
  private dropDeferred(connection: Connection) {
    const receptions = [...connection.deferredReceptions.values()];
    connection.deferredReceptions.clear();
    for (const slot of receptions) {
      slot.subscription.unsubscribe();
      slot.quality.complete();
      if (slot.track) this.retire(slot.track);
    }
  }
  /**
   * The SDK batches closes but stops only the first transceiver of a batch.
   * Stop every withdrawn reception and wait until negotiation removes it.
   */
  private stopClosing(matches: (transceiver: RTCRtpTransceiver) => boolean) {
    const connection = this.connection;
    if (!connection?.pc || !closable(connection.pc)) return;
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
  private wantsSource(source: MediaSource) {
    const local = this.state.local[source];
    return (
      this.publishing.has(source) ||
      (local.intended &&
        (this.usableCapture(source) || this.captureGrace.has(source)) &&
        this.demand[source])
    );
  }
  private wantsPublication(publication: RemotePublication) {
    return (
      this.publications.some((item) => item.id === publication.id) &&
      this.receiverDemand.some((item) => publicationKey(item) === publicationKey(publication))
    );
  }
  /** The snapshot still lists this participant's source and this window still shows it. */
  private wantsKey(key: string) {
    return (
      this.publications.some((item) => publicationKey(item) === key) &&
      this.receiverDemand.some((item) => publicationKey(item) === key)
    );
  }
  private showRemote(key: string, publication: RemotePublication, track: MediaStreamTrack) {
    clearTimeout(this.staleTimers.get(key));
    this.staleTimers.delete(key);
    const previous = this.state.remote.find((item) => publicationKey(item.publication) === key);
    this.state.remote = [
      ...this.state.remote.filter((item) => publicationKey(item.publication) !== key),
      { publication, track },
    ];
    if (previous && previous.track !== track) this.retire(previous.track);
  }
  /** Keeps the last media of a participant's source while its replacement arrives. */
  private markStale(key: string) {
    const entry = this.state.remote.find((item) => publicationKey(item.publication) === key);
    if (!entry) return;
    if (!entry.stale)
      this.state.remote = this.state.remote.map((item) =>
        item === entry ? { ...item, stale: true } : item,
      );
    if (this.staleTimers.has(key)) return;
    this.staleTimers.set(
      key,
      setTimeout(() => {
        this.staleTimers.delete(key);
        if (
          this.state.remote.some((item) => publicationKey(item.publication) === key && item.stale)
        )
          this.dropRemote(key);
      }, staleMs),
    );
  }
  private dropRemote(key: string) {
    clearTimeout(this.staleTimers.get(key));
    this.staleTimers.delete(key);
    const entry = this.state.remote.find((item) => publicationKey(item.publication) === key);
    if (!entry) return;
    this.state.remote = this.state.remote.filter((item) => item !== entry);
    this.retire(entry.track);
    this.emit();
  }
  /** Stops rendering a remote track that no entry or live reception shows. */
  private retire(track: MediaStreamTrack) {
    if (this.state.remote.some((item) => item.track === track)) return;
    if ([...this.receiving.values()].some((slot) => slot.track === track)) return;
    track.enabled = false;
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
    // A participant who republished keeps their last media until the new track arrives.
    if (!this.left && this.wantsKey(key)) this.markStale(key);
    else this.dropRemote(key);
    const connection = this.connection;
    // The SDK closes only a pull that delivered its track, and only on a closable peer.
    const transceiver = connection?.pc
      ?.getTransceivers()
      .find((item) => item.receiver.track === slot.track);
    if (
      slot.track &&
      connection?.pc &&
      (!closable(connection.pc) || transportTag(connection.pc, transceiver))
    ) {
      // Keep the SDK subscription until it can negotiate the close.
      const earlier = connection.deferredReceptions.get(key);
      if (earlier) this.releaseReception(earlier);
      connection.deferredReceptions.set(key, slot);
      this.retire(slot.track);
    } else this.releaseReception(slot);
    this.emit();
  }
  private newConnection(): Connection {
    const headers = new Headers();
    const connection: Connection = {
      headers,
      sdk: this.transport!.createTracks(this.iceServers, headers),
      subscriptions: new Subscription(),
      closing: [],
      deferredReceptions: new Map<string, Reception>(),
      stats: new MeetingMediaStats(),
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
            void Promise.resolve().then(() => this.recover(connection, "session-id-missing"));
            return;
          }
          if (connection.pc && connection.staleIce) {
            // The SDK rebuilt its peer with the ICE servers it captured at construction; use fresh ones.
            connection.sessionId = sessionId;
            void Promise.resolve().then(() => this.recover(connection, "stale-ice", false));
            return;
          }
          if (connection.pc) {
            // The SDK replaced a lost peer and re-runs every push and pull on the new one. This
            // runs before those re-runs, so slots released here are not re-run.
            this.record("sdk-replaced", connection.pc);
            this.recovering = true;
            this.dropDeferred(connection);
            for (const [source, slot] of this.publishing) {
              if (!this.captureGrace.has(source)) continue;
              // The SDK waits for sent bytes, so a muted capture would stall the new peer.
              this.endGrace(source);
              this.publishing.delete(source);
              slot.subscription.unsubscribe();
              slot.track.complete();
              slot.encodings.complete();
              slot.fallback?.dispose();
            }
            for (const [key, slot] of this.receiving) {
              if (!slot.track) continue;
              this.markStale(key);
              slot.track = undefined;
              if (this.stallStage(slot.publication) !== "bad")
                this.watchReception(connection, key, slot);
            }
          }
          connection.detachPeer?.();
          clearTimeout(connection.connectTimer);
          connection.connectTimer = undefined;
          connection.pc = pc;
          connection.stats = new MeetingMediaStats();
          this.state.metrics = undefined;
          const createOffer: (options?: RTCOfferOptions) => Promise<RTCSessionDescriptionInit> =
            // oxlint-disable-next-line typescript/no-deprecated -- Only the callback overload is deprecated; the SDK uses the promise API.
            pc.createOffer.bind(pc);
          // The SDK uses only the promise-based offer API on this peer.
          Object.defineProperty(pc, "createOffer", {
            configurable: true,
            value: async (options?: RTCOfferOptions) => {
              const offer = await createOffer(options);
              return {
                type: offer.type,
                sdp:
                  offer.sdp && normalizeOfferExtensions(offer.sdp, pc.currentLocalDescription?.sdp),
              };
            },
          });
          connection.sessionId = sessionId;
          connection.closing = [];
          clearTimeout(connection.closeTimer);
          connection.closeTimer = undefined;
          for (const [source, slot] of this.publishing) {
            slot.transceiver = undefined;
            slot.identities.clear();
            slot.identities.add(slot.track.value);
            slot.id = undefined;
            this.watchPublication(connection, source, slot);
          }
          for (const source of sources) this.setLocal(source, { published: false });
          // The old session's track names are gone with it.
          if (this.noteSending()) void this.schedule();
          const changed = () => {
            if (this.connection !== connection || this.left) return;
            if (pc.connectionState === "connected") this.transportReady(connection);
            this.updateConnectionState();
          };
          // Start any source that waited for a close to be negotiated.
          const negotiated = () => {
            if (this.connection !== connection || this.left) return;
            if (connection.deferredReceptions.size) this.transportReady(connection);
            if (!connection.closing.length) return;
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
    // The state describes the transport only; pending tracks show in the snapshot instead.
    const transport = connection?.pc?.connectionState;
    if (connection && transport === "connected") {
      connection.connected = true;
      this.recovering = false;
    }
    if (this.recoveryFailed) this.state.connection = "error";
    else if (!connection) this.state.connection = this.recoveryTimer ? "reconnecting" : "idle";
    else if (transport === "connected") this.state.connection = "connected";
    else
      this.state.connection =
        this.recovering || connection.connected ? "reconnecting" : "connecting";
    this.state.receptionErrors = [...this.stalls.values()].flatMap((stall) =>
      stall.stage === "bad" ? [stall.id] : [],
    );
    if (this.state.connection === "connected")
      this.state.error = this.state.receptionErrors.length
        ? "Some meeting media could not be received. Reconnect to try again."
        : null;
    if (connection) this.watchConnect(connection);
    this.watchHealth();
    this.emit();
  }
  /** Operations need a connected transport; a transport that never connects is replaced. */
  private watchConnect(connection: Connection) {
    if (!connection.started || connection.pc?.connectionState === "connected") {
      clearTimeout(connection.connectTimer);
      connection.connectTimer = undefined;
      return;
    }
    if (connection.connectTimer) return;
    connection.connectTimer = setTimeout(() => {
      connection.connectTimer = undefined;
      if (this.connection === connection && connection.pc?.connectionState !== "connected")
        this.recover(connection, "connect-stall");
    }, stallMs);
  }
  /** Only a sustained period of flowing media forgives earlier failed recoveries. */
  private watchHealth() {
    const healthy = this.state.connection === "connected" && this.flowing();
    if (!healthy || this.recoveryAttempts === 0) {
      clearTimeout(this.healthTimer);
      this.healthTimer = undefined;
      return;
    }
    if (this.healthTimer) return;
    this.healthTimer = setTimeout(() => {
      this.healthTimer = undefined;
      if (this.state.connection === "connected" && this.flowing()) this.recoveryAttempts = 0;
    }, healthyMs);
  }
  /** The transport connected or finished a negotiation: send deferred closes and held operations. */
  private transportReady(connection: Connection) {
    this.flushDeferred(connection);
    void this.schedule();
  }
  private watchPublication(connection: Connection, source: MediaSource, slot: Publication) {
    clearTimeout(slot.stallTimer);
    slot.stallTimer = setTimeout(() => {
      // A local publication that never gets an answer means the connection is broken.
      if (this.connection === connection && this.publishing.get(source) === slot)
        this.recover(connection, "publication-stall");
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
        this.recover(connection, "close-stall");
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
      this.recover(connection, "reception-stall");
      return;
    }
    const stage = this.stallStage(slot.publication);
    if (stage === "bad") return;
    if (stage === "replaced") {
      // It also stalled on a fresh, working connection: stop the SDK's otherwise unbounded retries.
      this.markStall(slot.publication, "bad");
      this.removeReception(key, slot);
      this.updateConnectionState();
      return;
    }
    if (stage === "retried") {
      // A retired session fails new operations while old slots still look ready.
      this.markStall(slot.publication, "replaced");
      this.recover(connection, "reception-stall", false);
      return;
    }
    this.markStall(slot.publication, "retried");
    this.removeReception(key, slot);
    void this.schedule();
  }
  /** Replace a connection the SDK will not replace itself; local capture survives. */
  private recover(connection: Connection, reason: MediaRecoveryReason, penalty = true) {
    if (this.left || this.connection !== connection) return;
    this.record(reason, connection.pc);
    this.reset();
    this.recovering = true;
    if (penalty && this.recoveryAttempts >= recoveryLimit) {
      this.recoveryFailed = true;
      this.report(new Error("Meeting media connection lost. Reconnect to try again."));
      return;
    }
    const delay = penalty
      ? Math.min(recoveryBaseMs * 2 ** this.recoveryAttempts++, recoveryMaxMs)
      : 0;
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
    this.state.metrics = undefined;
    clearTimeout(this.recoveryTimer);
    this.recoveryTimer = undefined;
    // A muted capture must not start a push on the next connection.
    for (const source of sources) this.endGrace(source);
    for (const slot of this.publishing.values()) {
      clearTimeout(slot.stallTimer);
      slot.subscription.unsubscribe();
      slot.track.complete();
      slot.encodings.complete();
      slot.fallback?.dispose();
    }
    this.publishing.clear();
    this.noteSending();
    for (const source of sources) this.setLocal(source, { published: false });
    for (const [key, slot] of this.receiving) this.removeReception(key, slot);
    if (!connection) return;
    this.dropDeferred(connection);
    clearTimeout(connection.idleTimer);
    clearTimeout(connection.closeTimer);
    clearTimeout(connection.connectTimer);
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
        if (JSON.stringify(this.sourceState()) !== this.reportedSources) {
          this.demandDirty = true;
          ++this.demandVersion;
        }
        let committed = true;
        if (this.demandDirty) {
          try {
            await this.heartbeat();
            this.demandFailures = 0;
            clearTimeout(this.demandRetryTimer);
            this.demandRetryTimer = undefined;
          } catch {
            // A failed demand write is a control-plane problem; media keeps running and the
            // caller's heartbeat handles lost access.
            committed = false;
            this.retryDemand();
          }
        }
        if (this.isLeft() || generation !== this.generation) return;
        this.reconcile(committed);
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
  private retryDemand() {
    if (this.left || this.demandRetryTimer) return;
    const delay = Math.min(demandRetryBaseMs * 2 ** this.demandFailures++, demandRetryMaxMs);
    this.demandRetryTimer = setTimeout(() => {
      this.demandRetryTimer = undefined;
      if (this.demandDirty) void this.schedule();
    }, delay);
  }
  private reconcile(demandCommitted: boolean) {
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
    // Cloudflare waits only five seconds for a transport, so after the first operation of a
    // connection, new operations wait until its peer is connected.
    const held = !!this.connection?.started && this.connection.pc?.connectionState !== "connected";
    let pushed = false;
    for (const source of sources) {
      if (!this.wantsSource(source)) {
        continue;
      }
      const track =
        this.state.local[source].intended && this.demand[source] && this.usableCapture(source)
          ? this.state.local[source].track
          : null;
      const current = this.publishing.get(source);
      if (current) {
        // A replacement capture swaps the track on the same publication.
        if (track && current.track.value !== track) {
          this.replaceSource(current, track);
        }
        if (!track && !this.captureGrace.has(source)) this.pausePublication(source);
        continue;
      }
      if (!track || this.recoveryTimer || this.recoveryFailed) continue;
      if (unanswered || held) {
        this.pushDeferred = true;
        continue;
      }
      pushed = true;
      const connection = this.connection ?? this.newConnection();
      connection.started = true;
      const slot: Publication = {
        track: new BehaviorSubject(track),
        encodings: new BehaviorSubject(this.encoding(source)),
        subscription: new Subscription(),
        identities: new Set([track]),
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
            if (
              slot.fallback &&
              slot.track.value !== slot.fallback.track &&
              slot.transceiver?.sender.track === slot.track.value
            ) {
              slot.fallback.dispose();
              slot.fallback = undefined;
            }
            slot.id = metadata.trackName;
            this.setLocal(source, { published: true });
            this.updateConnectionState();
            // Tell the server at once that this track sends, so others can pull it.
            if (this.noteSending()) void this.schedule();
            else this.startDeferredPush();
          },
          error: () =>
            this.report(new Error("Could not update meeting media. Reconnect to try again.")),
        }),
      );
    }
    for (const [key, slot] of this.receiving)
      if (!this.wantsPublication(slot.publication)) this.removeReception(key, slot);
    for (const publication of this.publications) {
      const key = publicationKey(publication);
      if (!this.wantsPublication(publication) || this.receiving.has(key) || !publication.media)
        continue;
      if (this.stallStage(publication) === "bad") continue;
      if (this.recoveryTimer || this.recoveryFailed) continue;
      // New pulls need the receiver demand the server accepted.
      if (!demandCommitted) continue;
      if (this.reviveReception(key, publication)) continue;
      // Pushes started in this pass on a new transport negotiate it first.
      if (held || (pushed && this.connection?.pc?.connectionState !== "connected")) continue;
      const connection = this.connection ?? this.newConnection();
      connection.started = true;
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
              track.enabled = slot.publication.enabled !== false;
              this.showRemote(key, slot.publication, track);
              this.updateConnectionState();
              this.startDeferredPush();
            },
            error: () => this.report(new Error("Could not receive meeting media.")),
          }),
      );
    }
    this.idle();
    this.updateConnectionState();
    // A withdrawn publication changed the sending list; report it without waiting.
    if (this.demandDirty && demandCommitted) void this.schedule();
  }
  private updateSourceHeaders = () => {
    if (!this.connection) return;
    const kinds = { microphone: "audio", camera: "video", screen: "screen" } as const;
    const entries = (this.connection.pc?.getTransceivers() ?? []).flatMap((transceiver) => {
      if (transceiver.direction === "stopped") return [];
      const source = sources.find((source) => {
        const slot = this.publishing.get(source);
        if (!slot) return false;
        if (slot.transceiver === transceiver) return true;
        if (transceiver.sender.track && slot.identities.has(transceiver.sender.track)) {
          slot.transceiver = transceiver;
          slot.identities.clear();
          return true;
        }
        return false;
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
    this.record("manual");
    ++this.generation;
    this.queue = Promise.resolve();
    this.reset();
    this.recovering = true;
    this.recoveryAttempts = 0;
    this.recoveryFailed = false;
    this.stalls.clear();
    this.demandDirty = true;
    ++this.demandVersion;
    clearTimeout(this.demandRetryTimer);
    this.demandRetryTimer = undefined;
    this.demandFailures = 0;
    await this.schedule();
  }
  async sampleAudioEnergy(): Promise<AudioEnergySample[]> {
    const connection = this.connection;
    if (!connection?.pc || this.isLeft()) return [];
    connection.statsRead ??= this.sampleConnectionStats(connection).finally(() => {
      connection.statsRead = undefined;
    });
    return connection.statsRead;
  }
  private async sampleConnectionStats(connection: Connection): Promise<AudioEnergySample[]> {
    const pc = connection.pc!;
    // One report serves idle detection, quality, bandwidth, speaker state and continued-flow checks.
    let report: RTCStatsReport;
    try {
      report = await pc.getStats();
    } catch {
      return [];
    }
    if (this.isLeft() || this.connection !== connection || connection.pc !== pc) return [];
    const bindings: MediaStatsBinding[] = [
      ...[...this.publishing].map(([source, slot]) => ({
        trackId: slot.track.value.id,
        direction: "send" as const,
        source,
        expected: this.sourceState()[source] && this.demand[source],
        muted: slot.track.value.muted,
      })),
      ...[...this.receiving.values()].flatMap((slot) =>
        slot.track
          ? [
              {
                trackId: slot.track.id,
                direction: "receive" as const,
                source: slot.publication.source,
                participantId: slot.publication.participantId,
                expected: slot.publication.enabled !== false,
                muted: slot.track.muted,
              },
            ]
          : [],
      ),
    ];
    const { metrics, stalled } = connection.stats.sample(report, bindings, Date.now());
    this.state.metrics = metrics;
    this.emit();
    for (const binding of stalled) {
      if (this.connection !== connection) break;
      if (binding.direction === "send") {
        this.recover(connection, "publication-stall");
        break;
      }
      const entry = [...this.receiving].find(([, slot]) => slot.track?.id === binding.trackId);
      if (entry) this.receptionStalled(connection, ...entry);
    }
    return (["send", "receive"] as const).flatMap((direction) => {
      const entries: AudioEnergySample[] = [];
      report.forEach(
        (stat: {
          id: string;
          type: string;
          kind?: string;
          trackIdentifier?: string;
          totalAudioEnergy?: number;
          totalSamplesDuration?: number;
        }) => {
          if (
            stat.type !== (direction === "receive" ? "inbound-rtp" : "media-source") ||
            stat.kind !== "audio"
          )
            return;
          if (
            direction === "send" &&
            (!this.sourceState().microphone ||
              this.state.local.microphone.track?.id !== stat.trackIdentifier)
          )
            return;
          if (
            direction === "receive" &&
            !this.state.remote.some(
              (entry) =>
                entry.publication.source === "microphone" &&
                entry.publication.enabled !== false &&
                entry.track.id === stat.trackIdentifier,
            )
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
    });
  }
  async leave() {
    if (this.left) return;
    this.left = true;
    ++this.generation;
    ++this.deviceScan;
    clearTimeout(this.iceRefreshTimer);
    this.environment.devices.removeEventListener("devicechange", this.deviceChanged);
    clearTimeout(this.healthTimer);
    clearTimeout(this.demandRetryTimer);
    this.reset();
    for (const source of sources) {
      this.setLocal(source, { intended: false });
      this.stopCapture(source);
    }
    for (const timer of this.staleTimers.values()) clearTimeout(timer);
    this.staleTimers.clear();
    for (const entry of this.state.remote) entry.track.enabled = false;
    this.state.remote = [];
    this.state.connection = "left";
    this.emit();
    await this.transport
      ?.setReceiverDemand([], [], { microphone: false, camera: false, screen: false })
      .catch(() => undefined);
  }
}
