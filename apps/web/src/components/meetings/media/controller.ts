import type { DesktopMediaAPI } from "@substrate/contracts/desktop/media-ipc";
import type { MeetingSourceState } from "@substrate/contracts/meetings";

import { deepEqual } from "@tanstack/react-router";

import { sourceKinds } from "./demand";
import { meetingMediaError, screenCaptureError } from "./errors";
import { createMeetingFallback, type MeetingFallback } from "./fallback";
import { normalizeOfferExtensions } from "./offer";
import { collectAudioEnergy, MeetingMediaStats, type MediaStatsBinding } from "./stats";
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
  SpeakingAudioReading,
} from "./types";
import {
  mediaAudioConstraints,
  mediaScreenConstraints,
  mediaVideoConstraints,
  resolveMediaDeviceId,
  type MediaDevicePreferences,
} from "@/lib/device-preferences/media";
import { BehaviorSubject, Subscription, of } from "rxjs";

type DeviceSource = Exclude<MediaSource, "screen">;
const sources: MediaSource[] = ["microphone", "camera", "screen"];
const stallMs = 15_000;
const nextStallStage = { retried: "replaced", replaced: "bad" } as const;
const pubKey = (item: ReceiverDemand) => `${item.participantId}:${item.source}`;
const locator = (pub: RemotePublication) => `${pub.media?.sessionId}:${pub.media?.trackName}`;
const samePub = (a: { id: string; locator: string }, b: RemotePublication) =>
  a.id === b.id && a.locator === locator(b);
const closable = (pc?: RTCPeerConnection) =>
  pc?.connectionState === "connected" && pc.signalingState === "stable";
const transportTag = (pc?: RTCPeerConnection, t?: RTCRtpTransceiver) =>
  Boolean(
    pc &&
    t?.mid &&
    (pc.localDescription ?? pc.remoteDescription)?.sdp.match(/^a=group:BUNDLE\s+(\S+)/m)?.[1] ===
      t.mid,
  );
const emptyLocal = () => ({ intended: false, track: null, published: false });

function browserMediaEnvironment(): MeetingMediaEnvironment {
  const desktopWindow: Window & { readonly substrateMedia?: DesktopMediaAPI } = window;
  const bridge = desktopWindow.substrateMedia;
  return {
    devices: navigator.mediaDevices,
    beginScreenCapture: bridge ? () => bridge.beginScreenCapture() : undefined,
    getScreenCaptureFailure: bridge ? () => bridge.getScreenCaptureFailure() : undefined,
  };
}

class Deadlines<Key> {
  private readonly timers = new Map<Key, ReturnType<typeof setTimeout>>();
  has = (key: Key) => this.timers.has(key);
  cancel(key: Key) {
    const timer = this.timers.get(key);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(key);
    }
  }
  start(key: Key, delay: number, callback: () => void, replace = false) {
    if (replace) this.cancel(key);
    else if (this.timers.has(key)) return;
    const timer = setTimeout(() => {
      if (this.timers.get(key) === timer) {
        this.timers.delete(key);
        callback();
      }
    }, delay);
    this.timers.set(key, timer);
  }
  clear() {
    this.timers.forEach((timer) => clearTimeout(timer));
    this.timers.clear();
  }
}

interface Publication {
  track: BehaviorSubject<MediaStreamTrack>;
  encodings: BehaviorSubject<RTCRtpEncodingParameters[]>;
  subscription: Subscription;
  id?: string;
  fallback?: MeetingFallback;
  transceiver?: RTCRtpTransceiver;
  identities: Set<MediaStreamTrack>;
}
interface Reception {
  publication: RemotePublication;
  quality: BehaviorSubject<string>;
  subscription: Subscription;
  track?: MediaStreamTrack;
}
interface Stall {
  id: string;
  locator: string;
  stage: "retried" | "replaced" | "bad";
}
type ConnectionDeadline =
  | "idle"
  | "close"
  | "connect"
  | "health"
  | MediaSource
  | Publication
  | Reception;
interface Connection {
  timers: Deadlines<ConnectionDeadline>;
  sdk: MeetingTracks;
  headers: Headers;
  pc?: RTCPeerConnection;
  sessionId?: string;
  staleIce?: boolean;
  detachPeer?: () => void;
  sessionSub?: Subscription;
  closing: RTCRtpTransceiver[];
  connected?: boolean;
  deferredReceptions: Map<string, Reception>;
  stats: MeetingMediaStats;
  statsRead?: Promise<AudioEnergySample[]>;
  cancelStatsRead?: () => void;
}
const releasePublication = (slot: Publication) => {
  slot.subscription.unsubscribe();
  slot.track.complete();
  slot.encodings.complete();
  slot.fallback?.dispose();
};

/** Own capture and application demand. PartyTracks alone owns SDP and peer recovery. */
export class MeetingMediaController {
  private readonly listeners = new Set<() => void>();
  private state: MeetingMediaState = {
    local: { microphone: emptyLocal(), camera: emptyLocal(), screen: emptyLocal() },
    remote: [],
    connection: "idle",
    error: null,
  };
  private readonly captures = { microphone: 0, camera: 0, screen: 0 };
  private readonly devices: Partial<Record<MediaSource, string>> = {};
  private readonly resolvedDevices: Partial<Record<MediaSource, string>> = {};
  private readonly pendingCaptures = new Set<MediaSource>();
  private readonly captureErrors: Partial<Record<DeviceSource, string>> = {};
  private deviceScan = 0;
  private noiseSuppression = true;
  private demand: Record<MediaSource, boolean> = {
    microphone: false,
    camera: false,
    screen: false,
  };
  private receiverDemand: ReceiverDemand[] = [];
  private readonly demandByKey = new Map<string, ReceiverDemand>();
  private publications: RemotePublication[] = [];
  private demandVersion = 0;
  private demandDirty = true;
  private participantCount = 2;
  private pushDeferred = false;
  private screenSharing = false;
  private screenPending = false;
  private left = false;
  private connection?: Connection;
  private readonly publishing = new Map<MediaSource, Publication>();
  private readonly receiving = new Map<string, Reception>();
  private queue = Promise.resolve();
  private generation = 0;
  private iceServers: RTCIceServer[] = [];
  private readonly timers = new Deadlines<"ice" | "recovery" | "demand" | `stale:${string}`>();
  private iceRefresh?: Promise<void>;
  private recoveryAttempts = 0;
  private recoveryFailed = false;
  private recovering = false;
  private readonly stalls = new Map<string, Stall>();
  private demandAttempts = 0;
  private sentTracks = "";
  private reportedSources?: MeetingSourceState;
  private readonly recoveryEvents: MediaRecoveryEvent[] = [];
  private readonly deviceChanged = () => {
    void this.enumerateDevices().catch((e) => {
      if (!this.left)
        this.report(e instanceof Error ? e : new Error("Could not read media devices."));
    });
  };

  constructor(
    private transport?: MeetingMediaSignaling,
    private readonly environment: MeetingMediaEnvironment = browserMediaEnvironment(),
  ) {
    this.environment.devices.addEventListener("devicechange", this.deviceChanged);
  }
  private isLeft() {
    return this.left;
  }
  getSnapshot = (): MeetingMediaState => this.state;
  getRecoveryEvents = (): MediaRecoveryEvent[] => [...this.recoveryEvents];
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  private emit() {
    this.state = { ...this.state, local: { ...this.state.local } };
    this.listeners.forEach((fn) => fn());
  }
  private setLocal(source: MediaSource, patch: Partial<MeetingMediaState["local"][MediaSource]>) {
    this.state.local = { ...this.state.local, [source]: { ...this.state.local[source], ...patch } };
    this.emit();
  }
  private markDemandDirty() {
    this.demandDirty = true;
    ++this.demandVersion;
  }
  private record(reason: MediaRecoveryReason, pc = this.connection?.pc) {
    const event: MediaRecoveryEvent = {
      at: Date.now(),
      reason,
      connectionState: pc?.connectionState,
      iceConnectionState: pc?.iceConnectionState,
    };
    this.recoveryEvents.push(event);
    if (this.recoveryEvents.length > 20) this.recoveryEvents.shift();
    console.info("[meeting-media]", event);
  }
  attachSignaling(signaling: MeetingMediaSignaling, iceServers: RTCIceServer[]) {
    if (this.isLeft() || this.transport || this.connection)
      throw new Error("Media is already connected or closed.");
    this.transport = signaling;
    this.iceServers = iceServers;
    this.scheduleIceRefresh();
    return this.schedule();
  }
  private scheduleIceRefresh(delay = 11 * 60 * 60_000) {
    this.timers.cancel("ice");
    const hasTurn = this.iceServers.some((s) => s.username && s.credential);
    if (this.isLeft() || !this.transport?.getIceServers || !hasTurn) return;
    this.timers.start("ice", delay, () => void this.refreshIce());
  }
  private async refreshIce() {
    const getIceServers = this.transport?.getIceServers;
    if (!getIceServers || this.isLeft()) return;
    this.iceRefresh ??= (async () => {
      try {
        const servers = await getIceServers();
        if (this.isLeft()) return;
        this.iceServers = servers;
        this.scheduleIceRefresh();
        if (!this.connection) return;
        this.connection.staleIce = true;
        try {
          this.connection.pc?.setConfiguration({
            ...this.connection.pc.getConfiguration(),
            iceServers: servers,
          });
        } catch {
          /* Peer may already be closed; replacement is handled as stale. */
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
    const activeSources = this.sourceState();
    await this.transport.setReceiverDemand(
      this.receiverDemand.map(({ quality: _q, ...d }) => d),
      [...this.publishing.values()].flatMap((s) => (s.id ? [s.id] : [])),
      activeSources,
    );
    if (this.isLeft() || version !== this.demandVersion) return;
    this.reportedSources = { ...activeSources };
    this.demandDirty = false;
  }
  private usableCapture = (s: MediaSource) =>
    this.state.local[s].track?.readyState === "live" && !this.state.local[s].track.muted;
  private activeLocal = (s: MediaSource) => this.state.local[s].intended && this.usableCapture(s);
  private sourceState = () => ({
    microphone: this.activeLocal("microphone"),
    camera: this.activeLocal("camera"),
    screen: this.activeLocal("screen"),
  });
  private noteSending() {
    const tracks = [...this.publishing.values()].flatMap((s) => (s.id ? [s.id] : [])).join("|");
    if (tracks === this.sentTracks) return false;
    this.sentTracks = tracks;
    this.markDemandDirty();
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
          activeId && !devices.some((d) => d.kind === kind && d.deviceId === activeId);
        const needsTrack = !track && !this.pendingCaptures.has(source);
        if (resolved !== this.resolvedDevices[source] || missing || needsTrack)
          await this.capture(source);
      }),
    );
    return devices;
  }
  async applyDevicePreferences(
    prefs: Pick<MediaDevicePreferences, "microphoneId" | "cameraId" | "noiseSuppression">,
  ) {
    const micChanged =
      (this.devices.microphone ?? "") !== prefs.microphoneId ||
      this.noiseSuppression !== prefs.noiseSuppression;
    const camChanged = (this.devices.camera ?? "") !== prefs.cameraId;
    this.devices.microphone = prefs.microphoneId;
    this.devices.camera = prefs.cameraId;
    this.noiseSuppression = prefs.noiseSuppression;
    await Promise.all([
      micChanged && this.state.local.microphone.intended && this.capture("microphone"),
      camChanged && this.state.local.camera.intended && this.capture("camera"),
    ]);
  }
  async setDevice(source: DeviceSource, deviceId: string) {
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
    const lowOnly = this.screenSharing || this.participantCount > 9;
    let high: RTCRtpEncodingParameters = {
      maxBitrate: 300_000,
      maxFramerate: 15,
      scaleResolutionDownBy: 2,
    };
    if (lowOnly) high = { maxBitrate: 150_000, maxFramerate: 15, scaleResolutionDownBy: 4 };
    else if (this.participantCount <= 2)
      high = { maxBitrate: 900_000, maxFramerate: 24, scaleResolutionDownBy: 1 };
    else if (this.participantCount <= 4)
      high = { maxBitrate: 550_000, maxFramerate: 24, scaleResolutionDownBy: 1.5 };
    return [
      { rid: "l", maxBitrate: 150_000, maxFramerate: 15, scaleResolutionDownBy: 4, active: true },
      { rid: "h", ...high, active: !lowOnly },
    ];
  }
  private updateCameraEncoding() {
    const slot = this.publishing.get("camera");
    if (!slot) return;
    const next = this.encoding("camera");
    if (!deepEqual(slot.encodings.value, next)) slot.encodings.next(next);
  }
  async setIntent(source: DeviceSource, enabled: boolean) {
    if (this.isLeft()) return;
    if (this.state.error === this.captureErrors[source]) this.state.error = null;
    delete this.captureErrors[source];
    this.setLocal(source, { intended: enabled });
    if (enabled) await this.capture(source);
    else {
      this.stopCapture(source);
      await this.schedule();
    }
  }
  private async runCapture(
    source: MediaSource,
    acquire: (stale: () => boolean) => Promise<MediaStream | undefined>,
  ) {
    const rev = ++this.captures[source];
    const stale = () => this.isLeft() || rev !== this.captures[source];
    const stream = await acquire(stale);
    if (!stream) return;
    if (stale() || (source !== "screen" && !this.state.local[source].intended))
      return stream.getTracks().forEach((t) => t.stop());
    this.installCapture(source, stream);
    await this.schedule();
  }
  /** Invoke only from a user gesture. Never reopen a picker during SDK recovery. */
  async startScreenShare() {
    if (this.isLeft() || this.screenPending) return;
    this.screenPending = true;
    try {
      await this.runCapture("screen", async (stale) => {
        if (this.environment.beginScreenCapture) {
          const started = await this.environment.beginScreenCapture();
          if (stale()) return;
          if (!started) throw screenCaptureError("busy");
        }
        try {
          return await this.environment.devices.getDisplayMedia({
            video: mediaScreenConstraints(),
            audio: false,
          });
        } catch (error) {
          if (stale()) return;
          const failure = await this.environment.getScreenCaptureFailure?.();
          if (stale() || failure === "cancelled") return;
          throw failure ? screenCaptureError(failure) : error;
        }
      });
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
    if (sources.every((s) => this.demand[s] === demand[s])) return this.queue;
    this.demand = { ...demand };
    for (const s of sources) if (!demand[s]) this.pausePublication(s);
    return this.schedule();
  }
  setSubscriptions(demand: ReceiverDemand[], publications: RemotePublication[]) {
    const sig = (items: ReceiverDemand[]) => items.map(pubKey).sort().join("|");
    if (sig(demand) !== sig(this.receiverDemand)) this.markDemandDirty();
    this.receiverDemand = [...demand];
    this.demandByKey.clear();
    for (const item of demand) {
      const key = pubKey(item);
      if (!this.demandByKey.has(key)) this.demandByKey.set(key, item);
    }
    this.publications = [...publications];
    const byId = new Map(publications.map((p) => [p.id, p]));
    for (const [key, stall] of this.stalls) {
      const pub = byId.get(stall.id);
      if (!pub || pubKey(pub) !== key || !samePub(stall, pub)) this.stalls.delete(key);
    }
    this.state.remote = this.state.remote.map((entry) => {
      const pub = byId.get(entry.publication.id);
      if (!pub) return entry;
      entry.track.enabled = pub.enabled !== false;
      return { ...entry, publication: pub };
    });
    for (const [key, slot] of this.receiving) {
      const pub = byId.get(slot.publication.id);
      if (!pub || !this.demandByKey.has(key)) this.removeReception(key, slot);
      else {
        slot.publication = pub;
        const quality = this.wantedQuality(key);
        if (slot.quality.value !== quality) slot.quality.next(quality);
      }
    }
    for (const entry of this.state.remote) {
      const key = pubKey(entry.publication);
      if (entry.stale && !this.wants(key)) this.setRemote(key, null);
    }
    return this.schedule();
  }
  private async capture(source: DeviceSource) {
    if (this.isLeft()) return;
    ++this.deviceScan;
    this.pendingCaptures.add(source);
    const rev = this.captures[source] + 1;
    try {
      await this.runCapture(source, async (stale) => {
        const devices = await this.environment.devices.enumerateDevices();
        if (stale()) return;
        const kind = source === "microphone" ? "audioinput" : "videoinput";
        const deviceId = resolveMediaDeviceId(this.devices[source] ?? "", kind, devices);
        this.resolvedDevices[source] = deviceId;
        const get = (id: string) =>
          this.environment.devices.getUserMedia({
            audio:
              source === "microphone" ? mediaAudioConstraints(id, this.noiseSuppression) : false,
            video: source === "camera" ? mediaVideoConstraints(id) : false,
          });
        try {
          return await get(deviceId);
        } catch (error) {
          if (stale()) return;
          const retryDefault =
            deviceId &&
            error instanceof DOMException &&
            (error.name === "NotFoundError" || error.name === "OverconstrainedError");
          if (!retryDefault) throw error;
          this.resolvedDevices[source] = "";
          return await get("");
        }
      });
    } catch (error) {
      if (
        !this.isLeft() &&
        rev === this.captures[source] &&
        this.state.local[source].track?.readyState !== "live"
      ) {
        this.captureErrors[source] = this.state.error = meetingMediaError(error, source);
        this.setLocal(source, { intended: false });
        this.stopCapture(source);
        await this.schedule();
      }
      throw error;
    } finally {
      if (rev === this.captures[source]) this.pendingCaptures.delete(source);
    }
  }
  private installCapture(source: MediaSource, stream: MediaStream) {
    const track = stream
      .getTracks()
      .find((t) => t.kind === (source === "microphone" ? "audio" : "video"));
    for (const item of stream.getTracks()) if (item !== track) item.stop();
    if (!track) throw new Error("Capture returned no media track.");
    if (track.kind === "video" && "contentHint" in track) {
      try {
        track.contentHint = source === "screen" ? "detail" : "motion";
      } catch {
        /* Read-only on some native capture tracks. */
      }
    }
    const old = this.state.local[source].track;
    if (source !== "screen") {
      if (this.state.error === this.captureErrors[source]) this.state.error = null;
      delete this.captureErrors[source];
    }
    this.setLocal(source, { intended: true, track });
    old?.stop();
    if (!track.muted) this.connection?.timers.cancel(source);
    const isCurrent = () => this.state.local[source].track === track;
    track.addEventListener("ended", () => {
      if (!isCurrent()) return;
      if (source !== "screen" && this.state.local[source].intended && !this.left) {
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
      if (!isCurrent() || this.startGrace(source)) return;
      this.pausePublication(source);
      void this.schedule();
    });
    track.addEventListener("unmute", () => {
      if (!isCurrent()) return;
      this.connection?.timers.cancel(source);
      void this.schedule();
    });
  }
  private startGrace(source: MediaSource) {
    if (!this.connection || !this.publishing.get(source)?.id) return false;
    this.connection.timers.start(source, 20_000, () => {
      if (!this.left && !this.usableCapture(source)) {
        this.pausePublication(source);
        void this.schedule();
      }
    });
    return true;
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
    this.connection?.timers.cancel(source);
    slot.fallback ??= (this.environment.createFallback ?? createMeetingFallback)(source);
    this.replaceSource(slot, slot.fallback.track);
  }
  private replaceSource(slot: Publication, track: MediaStreamTrack) {
    if (slot.track.value === track) return;
    if (!slot.transceiver) slot.identities.add(track);
    slot.track.next(track);
    this.updateSourceHeaders();
  }
  private receiverTransceiver = (pc?: RTCPeerConnection, track?: MediaStreamTrack) =>
    track ? pc?.getTransceivers().find((i) => i.receiver.track === track) : undefined;
  private wantedQuality = (key: string) =>
    this.demandByKey.get(key)?.quality === "low" ? "l" : "h";
  private disposeReception(slot: Reception, closeTransceiver: boolean) {
    this.connection?.timers.cancel(slot);
    if (slot.track) {
      if (closeTransceiver) this.stopClosing((t) => t.receiver.track === slot.track);
      this.retire(slot.track);
    }
    slot.subscription.unsubscribe();
    slot.quality.complete();
  }
  private reviveReception(key: string, pub: RemotePublication) {
    const connection = this.connection;
    const slot = connection?.deferredReceptions.get(key);
    if (!connection || !slot) return false;
    if (!samePub({ id: slot.publication.id, locator: locator(slot.publication) }, pub))
      return false;
    connection.deferredReceptions.delete(key);
    slot.publication = pub;
    this.receiving.set(key, slot);
    const quality = this.wantedQuality(key);
    if (slot.quality.value !== quality) slot.quality.next(quality);
    if (slot.track) {
      slot.track.enabled = pub.enabled;
      this.setRemote(key, { publication: pub, track: slot.track });
    } else this.watchReception(connection, key, slot);
    return true;
  }
  private flushDeferred(connection: Connection) {
    if (!closable(connection.pc)) return;
    const receptions = [...connection.deferredReceptions.values()];
    connection.deferredReceptions.clear();
    for (const slot of receptions) {
      if (transportTag(connection.pc, this.receiverTransceiver(connection.pc, slot.track)))
        connection.deferredReceptions.set(pubKey(slot.publication), slot);
      else this.disposeReception(slot, true);
    }
  }
  private stopClosing(matches: (t: RTCRtpTransceiver) => boolean) {
    const connection = this.connection;
    if (!connection?.pc || !closable(connection.pc)) return;
    const closing = connection.pc
      .getTransceivers()
      .filter((t) => t.currentDirection && t.currentDirection !== "stopped" && matches(t));
    closing.forEach((t) => t.stop());
    connection.closing.push(...closing);
    if (closing.length)
      connection.timers.start("close", stallMs, () => {
        if (this.connection === connection && this.closingPending(connection))
          this.recover(connection, "close-stall");
      });
  }
  private wantsSource(source: MediaSource) {
    if (this.publishing.has(source)) return true;
    const ready = this.usableCapture(source) || this.connection?.timers.has(source);
    return Boolean(this.state.local[source].intended && ready && this.demand[source]);
  }
  private wants(key: string) {
    return this.demandByKey.has(key) && this.publications.some((i) => pubKey(i) === key);
  }
  private setRemote(
    key: string,
    next: { publication: RemotePublication; track: MediaStreamTrack } | "stale" | null,
  ) {
    const entry = this.state.remote.find((i) => pubKey(i.publication) === key);
    if (next === "stale") {
      if (!entry) return;
      if (!entry.stale)
        this.state.remote = this.state.remote.map((i) => (i === entry ? { ...i, stale: true } : i));
      return this.timers.start(`stale:${key}`, 10_000, () => {
        if (this.state.remote.find((i) => pubKey(i.publication) === key)?.stale)
          this.setRemote(key, null);
      });
    }
    this.timers.cancel(`stale:${key}`);
    if (next === null) {
      if (!entry) return;
      this.state.remote = this.state.remote.filter((i) => i !== entry);
      this.retire(entry.track);
      return this.emit();
    }
    this.state.remote = [...this.state.remote.filter((i) => i !== entry), next];
    if (entry && entry.track !== next.track) this.retire(entry.track);
  }
  private retire(track: MediaStreamTrack) {
    if (this.state.remote.some((i) => i.track === track)) return;
    if ([...this.receiving.values()].some((s) => s.track === track)) return;
    track.enabled = false;
  }
  private removeReception(key: string, slot: Reception) {
    this.receiving.delete(key);
    this.connection?.timers.cancel(slot);
    this.setRemote(key, !this.left && this.wants(key) ? "stale" : null);
    const connection = this.connection;
    const mustDefer =
      connection?.pc &&
      (!closable(connection.pc) ||
        transportTag(connection.pc, this.receiverTransceiver(connection.pc, slot.track)));
    if (slot.track && mustDefer) {
      const earlier = connection.deferredReceptions.get(key);
      if (earlier) this.disposeReception(earlier, true);
      connection.deferredReceptions.set(key, slot);
      this.retire(slot.track);
    } else this.disposeReception(slot, true);
    this.emit();
  }
  private ensureConnection(): Connection {
    if (this.connection) return this.connection;
    const headers = new Headers();
    const connection: Connection = {
      headers,
      sdk: this.transport!.createTracks(this.iceServers, headers),
      timers: new Deadlines<ConnectionDeadline>(),
      closing: [],
      deferredReceptions: new Map<string, Reception>(),
      stats: new MeetingMediaStats(),
    };
    this.connection = connection;
    connection.sdk.history.addEventListener("logentry", this.updateSourceHeaders);
    connection.sessionSub = connection.sdk.session$.subscribe({
      next: ({ peerConnection: pc, sessionId }) =>
        this.handlePeerSession(connection, pc, sessionId),
      error: () => this.report(new Error("Meeting media connection lost. Reconnect to try again.")),
    });
    return connection;
  }
  private handlePeerSession(connection: Connection, pc: RTCPeerConnection, sessionId: string) {
    if (this.left || this.connection !== connection) return;
    if (!sessionId)
      return void Promise.resolve().then(() => this.recover(connection, "session-id-missing"));
    if (connection.pc && connection.staleIce) {
      connection.sessionId = sessionId;
      return void Promise.resolve().then(() => this.recover(connection, "stale-ice", false));
    }
    if (connection.pc) {
      this.record("sdk-replaced", connection.pc);
      this.recovering = true;
      connection.deferredReceptions.forEach((slot) => this.disposeReception(slot, false));
      connection.deferredReceptions.clear();
      for (const [source, slot] of this.publishing) {
        if (!connection.timers.has(source)) continue;
        connection.timers.cancel(source);
        this.publishing.delete(source);
        releasePublication(slot);
      }
      for (const [key, slot] of this.receiving) {
        if (slot.track) this.setRemote(key, "stale");
        slot.track = undefined;
        if (this.stallStage(slot.publication) !== "bad") this.watchReception(connection, key, slot);
      }
    }
    connection.detachPeer?.();
    connection.cancelStatsRead?.();
    connection.timers.cancel("connect");
    connection.timers.cancel("close");
    Object.assign(connection, {
      pc,
      sessionId,
      closing: [],
      stats: new MeetingMediaStats(),
      statsRead: undefined,
      cancelStatsRead: undefined,
    });
    this.state.metrics = undefined;
    const createOffer: (options?: RTCOfferOptions) => Promise<RTCSessionDescriptionInit> =
      // oxlint-disable-next-line typescript/no-deprecated -- Only the callback overload is deprecated; the SDK uses the promise API.
      pc.createOffer.bind(pc);
    Object.defineProperty(pc, "createOffer", {
      configurable: true,
      value: async (options?: RTCOfferOptions) => {
        const offer = await createOffer(options);
        return {
          type: offer.type,
          sdp: offer.sdp && normalizeOfferExtensions(offer.sdp, pc.currentLocalDescription?.sdp),
        };
      },
    });
    for (const [source, slot] of this.publishing) {
      slot.transceiver = slot.id = undefined;
      slot.identities = new Set([slot.track.value]);
      this.watchPublication(connection, source, slot);
    }
    for (const source of sources) this.setLocal(source, { published: false });
    if (this.noteSending()) void this.schedule();
    const onPeerEvent = (event: Event) => {
      if (this.connection !== connection || this.left) return;
      const shouldFlush =
        event.type === "connectionstatechange"
          ? pc.connectionState === "connected"
          : connection.deferredReceptions.size > 0;
      if (shouldFlush) {
        this.flushDeferred(connection);
        void this.schedule();
      }
      if (event.type === "connectionstatechange") this.updateConnectionState();
      else if (connection.closing.length && !this.closingPending(connection) && this.pushDeferred)
        void this.schedule();
    };
    pc.addEventListener("connectionstatechange", onPeerEvent);
    pc.addEventListener("signalingstatechange", onPeerEvent);
    connection.detachPeer = () => {
      pc.removeEventListener("connectionstatechange", onPeerEvent);
      pc.removeEventListener("signalingstatechange", onPeerEvent);
    };
    this.updateConnectionState();
  }
  private updateConnectionState() {
    if (this.left) return;
    const flowing = this.flowing();
    const connection = this.connection;
    for (const [key, slot] of this.receiving) {
      if (slot.track || this.stallStage(slot.publication) !== "bad") continue;
      if (flowing) connection?.timers.cancel(slot);
      else if (connection && !connection.timers.has(slot))
        this.watchReception(connection, key, slot);
    }
    const transport = connection?.pc?.connectionState;
    if (connection && transport === "connected") {
      connection.connected = true;
      this.recovering = false;
    }
    if (this.recoveryFailed) this.state.connection = "error";
    else if (!connection)
      this.state.connection = this.timers.has("recovery") ? "reconnecting" : "idle";
    else if (transport === "connected") this.state.connection = "connected";
    else
      this.state.connection =
        this.recovering || connection.connected ? "reconnecting" : "connecting";
    this.state.receptionErrors = [...this.stalls.values()].flatMap((s) =>
      s.stage === "bad" ? [s.id] : [],
    );
    if (this.state.connection === "connected")
      this.state.error = this.state.receptionErrors.length
        ? "Some meeting media could not be received. Reconnect to try again."
        : (Object.values(this.captureErrors)[0] ?? null);
    if (connection) {
      if (transport === "connected") connection.timers.cancel("connect");
      else
        connection.timers.start("connect", stallMs, () => {
          if (this.connection === connection && connection.pc?.connectionState !== "connected")
            this.recover(connection, "connect-stall");
        });
      if (this.state.connection === "connected" && flowing && this.recoveryAttempts > 0)
        connection.timers.start("health", 30_000, () => {
          if (this.state.connection === "connected" && this.flowing()) this.recoveryAttempts = 0;
        });
      else connection.timers.cancel("health");
    }
    this.emit();
  }
  private watchPublication(connection: Connection, source: MediaSource, slot: Publication) {
    connection.timers.start(
      slot,
      stallMs,
      () => {
        if (this.connection === connection && this.publishing.get(source) === slot)
          this.recover(connection, "publication-stall");
      },
      true,
    );
  }
  private watchReception(connection: Connection, key: string, slot: Reception) {
    connection.timers.start(
      slot,
      stallMs,
      () => this.receptionStalled(connection, key, slot),
      true,
    );
  }
  private closingPending(connection: Connection) {
    if (!connection.closing.length) return false;
    const live = connection.pc?.getTransceivers() ?? [];
    connection.closing = connection.closing.filter(
      (t) => t.currentDirection !== "stopped" && live.includes(t),
    );
    if (!connection.closing.length) connection.timers.cancel("close");
    return connection.closing.length > 0;
  }
  private flowing = () =>
    [...this.publishing.values()].some((s) => s.id) ||
    [...this.receiving.values()].some((s) => s.track);
  private stallStage(publication: RemotePublication) {
    const key = pubKey(publication);
    const stall = this.stalls.get(key);
    if (stall && !samePub(stall, publication)) this.stalls.delete(key);
    return this.stalls.get(key)?.stage;
  }
  private receptionStalled(connection: Connection, key: string, slot: Reception) {
    if (this.left || this.connection !== connection || this.receiving.get(key) !== slot) return;
    if (!this.flowing()) return this.recover(connection, "reception-stall");
    const pub = slot.publication;
    const stage = this.stallStage(pub);
    if (stage === "bad") return;
    const next: Stall["stage"] = stage ? nextStallStage[stage] : "retried";
    this.stalls.set(key, { id: pub.id, locator: locator(pub), stage: next });
    if (next === "replaced") return this.recover(connection, "reception-stall", false);
    this.removeReception(key, slot);
    if (next === "bad") this.updateConnectionState();
    else void this.schedule();
  }
  private recover(connection: Connection, reason: MediaRecoveryReason, penalty = true) {
    if (this.left || this.connection !== connection) return;
    this.record(reason, connection.pc);
    this.reset();
    this.recovering = true;
    let delay: number | undefined = 0;
    if (penalty)
      delay = this.recoveryAttempts < 3 ? 1_000 * 2 ** this.recoveryAttempts++ : undefined;
    if (delay === undefined) {
      this.recoveryFailed = true;
      return this.report(new Error("Meeting media connection lost. Reconnect to try again."));
    }
    this.timers.start("recovery", delay, () => void this.schedule());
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
    this.timers.cancel("recovery");
    this.publishing.forEach(releasePublication);
    this.publishing.clear();
    this.noteSending();
    for (const source of sources) this.setLocal(source, { published: false });
    for (const [key, slot] of this.receiving) this.removeReception(key, slot);
    if (!connection) return;
    connection.cancelStatsRead?.();
    connection.deferredReceptions.forEach((slot) => this.disposeReception(slot, false));
    connection.deferredReceptions.clear();
    connection.timers.clear();
    connection.detachPeer?.();
    connection.sessionSub?.unsubscribe();
    connection.sdk.history.removeEventListener("logentry", this.updateSourceHeaders);
    if (connection.sessionId)
      void this.transport?.discardSession(connection.sessionId).catch(() => undefined);
  }
  private schedule(): Promise<void> {
    const gen = this.generation;
    const scheduled = this.queue
      .then(async () => {
        if (this.isLeft() || !this.transport || gen !== this.generation) return;
        if (!deepEqual(this.sourceState(), this.reportedSources)) this.markDemandDirty();
        let committed = true;
        if (this.demandDirty) {
          try {
            await this.heartbeat();
            if (this.isLeft() || gen !== this.generation) return;
            committed = !this.demandDirty;
            this.demandAttempts = 0;
            this.timers.cancel("demand");
          } catch {
            if (this.isLeft() || gen !== this.generation) return;
            committed = false;
            if (!this.timers.has("demand"))
              this.timers.start(
                "demand",
                Math.min(15_000, 1_000 * 2 ** this.demandAttempts++),
                () => this.demandDirty && void this.schedule(),
              );
          }
        }
        this.reconcile(committed);
      })
      .catch((e) => {
        if (!this.left && gen === this.generation)
          this.report(e instanceof Error ? e : new Error("Could not update meeting demand."));
      });
    this.queue = scheduled;
    return scheduled;
  }
  private reconcile(demandCommitted: boolean) {
    const unanswered =
      [...this.publishing.values()].some((s) => !s.id) ||
      (!!this.connection && this.closingPending(this.connection)) ||
      [...this.receiving.values()].some((s) => !s.track && !this.stallStage(s.publication));
    this.pushDeferred = false;
    const held = !!this.connection && this.connection.pc?.connectionState !== "connected";
    const blockedRecovery = this.timers.has("recovery") || this.recoveryFailed;
    let pushed = false;
    for (const source of sources) {
      if (!this.wantsSource(source)) continue;
      const track =
        this.activeLocal(source) && this.demand[source] ? this.state.local[source].track : null;
      const current = this.publishing.get(source);
      if (current) {
        if (track && current.track.value !== track) this.replaceSource(current, track);
        if (!track && !this.connection?.timers.has(source)) this.pausePublication(source);
        continue;
      }
      if (!track || blockedRecovery) continue;
      if (unanswered || held) {
        this.pushDeferred = true;
        continue;
      }
      pushed = true;
      const connection = this.ensureConnection();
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
          next: (meta) => {
            if (this.left || this.connection !== connection || this.publishing.get(source) !== slot)
              return;
            connection.timers.cancel(slot);
            if (
              slot.fallback &&
              slot.track.value !== slot.fallback.track &&
              slot.transceiver?.sender.track === slot.track.value
            ) {
              slot.fallback.dispose();
              slot.fallback = undefined;
            }
            slot.id = meta.trackName;
            this.setLocal(source, { published: true });
            this.updateConnectionState();
            if (this.noteSending() || this.pushDeferred) void this.schedule();
          },
          error: () =>
            this.report(new Error("Could not update meeting media. Reconnect to try again.")),
        }),
      );
    }
    for (const pub of this.publications) {
      const key = pubKey(pub);
      if (!this.demandByKey.has(key) || this.receiving.has(key) || !pub.media) continue;
      if (this.stallStage(pub) === "bad" || blockedRecovery || !demandCommitted) continue;
      if (this.reviveReception(key, pub)) continue;
      if (held || (pushed && this.connection?.pc?.connectionState !== "connected")) continue;
      const connection = this.ensureConnection();
      const slot: Reception = {
        publication: pub,
        quality: new BehaviorSubject(this.wantedQuality(key)),
        subscription: new Subscription(),
      };
      this.receiving.set(key, slot);
      this.watchReception(connection, key, slot);
      slot.subscription.add(
        connection.sdk
          .pull(
            of(pub.media),
            pub.source === "camera" ? { simulcast: { preferredRid$: slot.quality } } : undefined,
          )
          .subscribe({
            next: (track) => {
              if (this.left || this.connection !== connection || this.receiving.get(key) !== slot) {
                track.enabled = false;
                return;
              }
              connection.timers.cancel(slot);
              this.stalls.delete(key);
              slot.track = track;
              track.enabled = slot.publication.enabled !== false;
              this.setRemote(key, { publication: slot.publication, track });
              this.updateConnectionState();
              if (this.pushDeferred) void this.schedule();
            },
            error: () => this.report(new Error("Could not receive meeting media.")),
          }),
      );
    }
    if (this.connection) {
      const connection = this.connection;
      if (this.publishing.size + this.receiving.size) connection.timers.cancel("idle");
      else
        connection.timers.start("idle", stallMs, () => {
          if (this.connection === connection) {
            this.reset();
            this.updateConnectionState();
          }
        });
    }
    this.updateConnectionState();
    if (this.demandDirty && demandCommitted) void this.schedule();
  }
  private updateSourceHeaders = () => {
    if (!this.connection) return;
    const entries = (this.connection.pc?.getTransceivers() ?? []).flatMap((t) => {
      if (t.direction === "stopped" || !t.mid) return [];
      const source = sources.find((name) => {
        const slot = this.publishing.get(name);
        if (!slot) return false;
        if (slot.transceiver === t) return true;
        if (t.sender.track && slot.identities.has(t.sender.track)) {
          slot.transceiver = t;
          slot.identities.clear();
          return true;
        }
        return false;
      });
      return source ? [[t.mid, sourceKinds[source]]] : [];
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
    this.recoveryAttempts = this.demandAttempts = 0;
    this.recoveryFailed = false;
    this.stalls.clear();
    this.markDemandDirty();
    this.timers.cancel("demand");
    await this.schedule();
  }
  async sampleAudioEnergy(): Promise<AudioEnergySample[]> {
    const connection = this.connection;
    if (!connection?.pc || this.isLeft()) return [];
    const stats = connection.stats;
    if (!connection.statsRead) {
      const cancelled = Promise.withResolvers<AudioEnergySample[]>();
      connection.cancelStatsRead = () => cancelled.resolve([]);
      connection.statsRead = Promise.race([
        this.sampleConnectionStats(connection, stats),
        cancelled.promise,
      ]).finally(() => {
        if (connection.stats === stats) {
          connection.statsRead = undefined;
          connection.cancelStatsRead = undefined;
        }
      });
    }
    return connection.statsRead;
  }
  async sampleSpeakingSources(): Promise<SpeakingAudioReading[]> {
    const connection = this.connection;
    const pc = connection?.pc;
    if (!pc || this.isLeft()) return [];
    const read = async (
      direction: "send" | "receive",
      trackId: string,
      getStats: () => Promise<RTCStatsReport>,
      participantId?: string,
    ): Promise<SpeakingAudioReading | null> => {
      try {
        const s = collectAudioEnergy(await getStats(), direction, (id) => !id || id === trackId).at(
          -1,
        );
        return { direction, participantId, trackId, energy: s?.energy, duration: s?.duration };
      } catch {
        return null;
      }
    };
    const reads: Promise<SpeakingAudioReading | null>[] = [];
    const localMic = this.publishing.get("microphone");
    if (localMic && this.activeLocal("microphone") && this.demand.microphone) {
      const track = localMic.track.value;
      const sender = localMic.transceiver?.sender ?? pc.getSenders().find((i) => i.track === track);
      if (sender) reads.push(read("send", track.id, () => sender.getStats()));
    }
    let receivers: Map<MediaStreamTrack, RTCRtpReceiver> | undefined;
    for (const slot of this.receiving.values()) {
      const track = slot.track;
      const activeMic =
        slot.publication.source === "microphone" && slot.publication.enabled !== false;
      const liveTrack = Boolean(track && track.readyState !== "ended" && track.enabled);
      if (!activeMic || !liveTrack || !track) continue;
      if (!receivers) {
        receivers = new Map<MediaStreamTrack, RTCRtpReceiver>();
        for (const receiver of pc.getReceivers()) {
          const key = receiver.track;
          if (!receivers.has(key)) receivers.set(key, receiver);
        }
      }
      const receiver = receivers.get(track);
      if (receiver)
        reads.push(
          read("receive", track.id, () => receiver.getStats(), slot.publication.participantId),
        );
    }
    if (!reads.length) return [];
    const results = await Promise.all(reads);
    if (this.isLeft() || this.connection !== connection) return [];
    return results.filter((e): e is SpeakingAudioReading => e !== null);
  }
  private async sampleConnectionStats(
    connection: Connection,
    stats: MeetingMediaStats,
  ): Promise<AudioEnergySample[]> {
    let report: RTCStatsReport;
    try {
      report = await connection.pc!.getStats();
    } catch {
      return [];
    }
    if (this.isLeft() || this.connection !== connection || connection.stats !== stats) return [];
    const bindings: MediaStatsBinding[] = [
      ...[...this.publishing].map(([source, slot]) => ({
        trackId: slot.track.value.id,
        direction: "send" as const,
        source,
        expected: this.activeLocal(source) && this.demand[source],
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
    const { metrics, stalled } = stats.sample(report, bindings, Date.now());
    this.state.metrics = metrics;
    this.emit();
    for (const binding of stalled) {
      if (this.connection !== connection) break;
      if (binding.direction === "send") {
        this.recover(connection, "publication-stall");
        break;
      }
      const entry = [...this.receiving].find(([, s]) => s.track?.id === binding.trackId);
      if (entry) this.receptionStalled(connection, ...entry);
    }
    const localMicId = this.activeLocal("microphone")
      ? this.state.local.microphone.track?.id
      : undefined;
    const remoteMicIds = new Set(
      this.state.remote
        .filter((e) => e.publication.source === "microphone" && e.publication.enabled !== false)
        .map((e) => e.track.id),
    );
    return [
      ...collectAudioEnergy(report, "send", (id) => Boolean(localMicId && id === localMicId)),
      ...collectAudioEnergy(report, "receive", (id) => Boolean(id && remoteMicIds.has(id))),
    ];
  }
  async leave() {
    if (this.left) return;
    this.left = true;
    ++this.generation;
    ++this.deviceScan;
    this.reset();
    this.timers.clear();
    this.environment.devices.removeEventListener("devicechange", this.deviceChanged);
    for (const source of sources) {
      this.setLocal(source, { intended: false });
      this.stopCapture(source);
    }
    this.state.remote.forEach((e) => {
      e.track.enabled = false;
    });
    this.state.remote = [];
    this.state.connection = "left";
    this.emit();
    await this.transport
      ?.setReceiverDemand([], [], { microphone: false, camera: false, screen: false })
      .catch(() => undefined);
  }
}
