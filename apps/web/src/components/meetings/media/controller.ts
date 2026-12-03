import { browserMediaEnvironment } from "./environment";
import { applyExchange, localDescription } from "./peer";
import { PublicationChangedError } from "./publication-changed";
import { screenCaptureError } from "./screen-capture-error";
import type {
  AudioEnergySample,
  MediaSource,
  MediaDirection,
  MeetingMediaEnvironment,
  MeetingMediaSignaling,
  MeetingMediaState,
  ReceiverDemand,
  RemotePublication,
  CameraQuality,
} from "./types";
import {
  mediaVideoConstraints,
  mediaScreenConstraints,
  mediaAudioConstraints,
  resolveMediaDeviceId,
  type MediaDevicePreferences,
} from "@/lib/device-preferences/media";

const sources: MediaSource[] = ["microphone", "camera", "screen"];
const iceRefreshAgeMs = 11 * 60 * 60_000;

interface Connection {
  pc: RTCPeerConnection;
  sessionId?: string;
  direction: MediaDirection;
  generation: number;
  disposed: boolean;
  queue: Promise<void>;
  tracks: Map<string, MediaSlot>;
}

interface MediaSlot {
  id?: string;
  observed?: boolean;
  mid: string;
  transceiver: RTCRtpTransceiver;
  capture?: MediaStreamTrack;
  publication?: RemotePublication;
  closing?: boolean;
  retryAt?: number;
  quality?: CameraQuality;
  qualityRetryAt?: number;
  qualityRetries?: number;
}

function publicationKey(publication: ReceiverDemand) {
  return `${publication.participantId}:${publication.source}`;
}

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
  private demandDirty = true;
  private demandVersion = 0;
  private participantCount = 2;
  private screenSharing = false;
  private publications: RemotePublication[] = [];
  private send?: Connection;
  private receive?: Connection;
  private generation = 0;
  private readonly attempts = { send: 0, receive: 0 };
  private left = false;
  private isLeft() {
    return this.left;
  }
  private hasDemand(source: MediaSource) {
    return this.demand[source];
  }
  private queue: Promise<void> = Promise.resolve();
  private retryTimer?: ReturnType<typeof setTimeout>;
  private retries = 0;
  private closureTimer?: ReturnType<typeof setTimeout>;
  private closureDue = 0;
  private iceServers?: RTCIceServer[];
  private iceServersFetchedAt = 0;
  private iceRefreshTimer?: ReturnType<typeof setTimeout>;
  private iceRefresh?: Promise<void>;
  private iceRetryAt = 0;
  private readonly idleTimers: Partial<Record<MediaDirection, ReturnType<typeof setTimeout>>> = {};
  private publicationRefresh?: Promise<void>;

  constructor(
    private transport?: MeetingMediaSignaling,
    private readonly environment: MeetingMediaEnvironment = browserMediaEnvironment(),
  ) {
    this.environment.devices.addEventListener("devicechange", this.deviceChanged);
  }

  private get signaling() {
    if (!this.transport) throw new Error("Join the meeting before connecting media.");
    return this.transport;
  }

  attachSignaling(signaling: MeetingMediaSignaling, iceServers: RTCIceServer[]) {
    if (this.left || this.send || this.receive)
      throw new Error("Media is already connected or closed.");
    this.transport = signaling;
    this.iceServers = iceServers;
    this.iceServersFetchedAt = Date.now();
    this.iceRetryAt = 0;
    this.scheduleIceRefresh(iceRefreshAgeMs);
    this.demandDirty = true;
    ++this.demandVersion;
    return this.schedule();
  }

  /** Periodic lease renewal uses the same current demand writer as media changes. */
  async heartbeat(): Promise<void> {
    if (this.left || !this.transport) return;
    const version = this.demandVersion;
    const result = await this.signaling.setReceiverDemand(
      this.receiverDemand.map(({ quality: _quality, ...demand }) => demand),
    );
    if (version === this.demandVersion) this.demandDirty = false;
    let changed = false;
    for (const closed of result.closedPublications) {
      if (this.send?.sessionId !== closed.connectionId) continue;
      for (const source of sources) {
        const slot = this.send.tracks.get(source);
        if (!slot || slot.mid !== closed.mid || slot.closing) continue;
        this.detach(source);
        this.setLocal(source, { published: false });
        changed = true;
      }
    }
    if (changed) void this.schedule();
  }

  /** Snapshot absence is a hint; confirm it through the ordered signaling writer. */
  observePublishedTracks(ids: string[]) {
    if (this.left || this.publicationRefresh) return;
    let missing = false;
    for (const slot of this.send?.tracks.values() ?? []) {
      if (!slot.id || slot.closing) continue;
      if (ids.includes(slot.id)) slot.observed = true;
      else if (slot.observed) missing = true;
    }
    if (!missing) return;
    this.publicationRefresh = this.heartbeat()
      .catch((error) => {
        if (!this.left)
          this.report(
            error instanceof Error ? error : new Error("Could not refresh published media."),
          );
      })
      .finally(() => {
        this.publicationRefresh = undefined;
      });
  }

  getSnapshot = (): MeetingMediaState => this.state;

  async sampleAudioEnergy(): Promise<AudioEnergySample[]> {
    if (this.left) return [];
    const samples = await Promise.all(
      [this.receive, this.send].map(async (connection): Promise<AudioEnergySample[]> => {
        if (!connection) return [];
        // oxlint-disable-next-line deslop/no-runtime-typeof -- Test doubles and older peers may omit stats.
        if (typeof connection.pc.getStats !== "function") return [];
        try {
          const report = await connection.pc.getStats();
          if (!this.current(connection)) return [];
          const entries: AudioEnergySample[] = [];
          report.forEach(
            (stat: {
              id: string;
              type: string;
              kind?: string;
              totalAudioEnergy?: number;
              totalSamplesDuration?: number;
            }) => {
              const expectedType =
                connection.direction === "receive" ? "inbound-rtp" : "media-source";
              if (stat.type !== expectedType || stat.kind !== "audio") return;
              if (stat.totalAudioEnergy === undefined || stat.totalSamplesDuration === undefined)
                return;
              if (
                !Number.isFinite(stat.totalAudioEnergy) ||
                !Number.isFinite(stat.totalSamplesDuration)
              )
                return;
              entries.push({
                id: `${connection.direction}:${stat.id}`,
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

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private emit() {
    this.state = { ...this.state, local: { ...this.state.local } };
    for (const listener of this.listeners) listener();
  }

  private setLocal(source: MediaSource, patch: Partial<MeetingMediaState["local"][MediaSource]>) {
    this.state = {
      ...this.state,
      local: { ...this.state.local, [source]: { ...this.state.local[source], ...patch } },
    };
    this.emit();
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
        const activeMissing =
          activeId &&
          !devices.some((device) => device.kind === kind && device.deviceId === activeId);
        if (
          resolved !== this.resolvedDevices[source] ||
          activeMissing ||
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

  async setAudioProcessing(options: Pick<MediaDevicePreferences, "noiseSuppression">) {
    if (this.noiseSuppression === options.noiseSuppression) return;
    this.noiseSuppression = options.noiseSuppression;
    if (this.state.local.microphone.intended) await this.capture("microphone");
  }

  async setDevice(source: "microphone" | "camera", deviceId: string) {
    const changed = (this.devices[source] ?? "") !== deviceId;
    this.devices[source] = deviceId;
    if (changed && this.state.local[source].intended) await this.capture(source);
  }

  private encoding(source: MediaSource): RTCRtpEncodingParameters {
    if (source === "microphone") return { maxBitrate: 32_000 };
    if (source === "screen") return { maxBitrate: 1_500_000, maxFramerate: 15 };
    if (this.screenSharing || this.participantCount > 9)
      return { maxBitrate: 150_000, maxFramerate: 15, scaleResolutionDownBy: 4 };
    if (this.participantCount <= 2)
      return { maxBitrate: 900_000, maxFramerate: 24, scaleResolutionDownBy: 1 };
    if (this.participantCount <= 4)
      return { maxBitrate: 550_000, maxFramerate: 24, scaleResolutionDownBy: 1.5 };
    return { maxBitrate: 300_000, maxFramerate: 15, scaleResolutionDownBy: 2 };
  }

  setParticipantCount(count: number): void {
    this.participantCount = Math.max(1, count);
    this.updateCameraEncoding();
  }

  private cameraHighEncoding(): RTCRtpEncodingParameters {
    return {
      rid: "h",
      ...this.encoding("camera"),
      active: !this.screenSharing && this.participantCount <= 9,
    };
  }

  setScreenSharing(active: boolean): void {
    this.screenSharing = active;
    this.updateCameraEncoding();
  }

  private updateCameraEncoding(): void {
    const slot = this.send?.tracks.get("camera");
    if (!slot || slot.closing || slot.capture?.readyState !== "live") return;
    const sender = slot.transceiver.sender;
    // oxlint-disable-next-line deslop/no-runtime-typeof -- Older browser senders and test doubles may omit encoding parameter methods.
    if (typeof sender.getParameters !== "function" || typeof sender.setParameters !== "function")
      return;
    try {
      const parameters = sender.getParameters();
      const next = this.cameraHighEncoding();
      if (
        parameters.encodings.length &&
        parameters.encodings.every(
          (encoding) =>
            encoding.rid !== "h" ||
            (encoding.maxBitrate === next.maxBitrate &&
              encoding.maxFramerate === next.maxFramerate &&
              encoding.scaleResolutionDownBy === next.scaleResolutionDownBy &&
              encoding.active === next.active),
        )
      )
        return;
      parameters.encodings = parameters.encodings.map((encoding) =>
        encoding.rid === "h" ? { ...encoding, ...next } : encoding,
      );
      void sender.setParameters(parameters).catch(() => undefined);
    } catch {
      // A sender can close while a participant snapshot is being applied.
    }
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

  /** Call directly from a user gesture. Never called by reconnect or reconciliation. */
  async startScreenShare() {
    if (this.isLeft()) return;
    const revision = ++this.captures.screen;
    if (this.environment.beginScreenCapture) {
      await this.environment.beginScreenCapture();
      if (this.isLeft() || revision !== this.captures.screen) return;
    }
    // Browser fallback invokes capture before the first await to retain user activation.
    const capture = this.environment.devices.getDisplayMedia({
      video: mediaScreenConstraints(),
      audio: false,
    });
    let stream;
    try {
      stream = await capture;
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
  }

  async stopScreenShare() {
    this.setLocal("screen", { intended: false });
    this.stopCapture("screen");
    await this.schedule();
  }

  /** Feed only the server's authorized, live demand for this participant's sources. */
  updateDemand(demand: Record<MediaSource, boolean>) {
    if (sources.every((source) => this.demand[source] === demand[source])) return this.queue;
    this.demand = { ...demand };
    // Cut media immediately, not after an in-flight SDP request completes.
    for (const source of sources) {
      if (!demand[source]) {
        this.detach(source);
        this.setLocal(source, { published: false });
      }
    }
    return this.schedule();
  }

  /** Demand is independent of publications: a receiver asks before a source exists. */
  setSubscriptions(demand: ReceiverDemand[], publications: RemotePublication[]) {
    const demandKey = (items: ReceiverDemand[]) => items.map(publicationKey).sort().join("|");
    const qualityKey = (items: ReceiverDemand[]) =>
      items
        .map(
          (item) =>
            `${publicationKey(item)}:${item.source === "camera" ? (item.quality ?? "high") : ""}`,
        )
        .sort()
        .join("|");
    const publicationIds = (items: RemotePublication[]) =>
      items
        .map((item) => `${publicationKey(item)}:${item.id}`)
        .sort()
        .join("|");
    if (
      demandKey(demand) === demandKey(this.receiverDemand) &&
      qualityKey(demand) === qualityKey(this.receiverDemand) &&
      publicationIds(publications) === publicationIds(this.publications)
    )
      return this.queue;
    if (demandKey(demand) !== demandKey(this.receiverDemand)) {
      this.demandDirty = true;
      ++this.demandVersion;
    }
    this.receiverDemand = [...demand];
    this.publications = [...publications];
    for (const slot of this.receive?.tracks.values() ?? []) {
      const publication = slot.publication;
      if (
        publication &&
        (!demand.some(
          (item) =>
            item.participantId === publication.participantId && item.source === publication.source,
        ) ||
          !publications.some((item) => item.id === publication.id))
      ) {
        // Commit the withdrawal even if visibility returns before the queued close runs.
        slot.closing = true;
        slot.transceiver.receiver.track.enabled = false;
      }
    }
    // Do not expose the disabled old track when the stage becomes visible again
    // while its close/re-subscribe is still queued.
    const remote = this.state.remote.filter(
      (entry) =>
        demand.some((item) => publicationKey(item) === publicationKey(entry.publication)) &&
        publications.some((item) => item.id === entry.publication.id),
    );
    if (remote.length !== this.state.remote.length) {
      this.state.remote = remote;
      this.emit();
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
      const acquire = (id: string) => {
        return this.environment.devices.getUserMedia({
          audio: source === "microphone" ? mediaAudioConstraints(id, this.noiseSuppression) : false,
          video: source === "camera" ? mediaVideoConstraints(id) : false,
        });
      };
      let stream;
      try {
        stream = await acquire(deviceId);
      } catch (error) {
        if (this.isLeft() || revision !== this.captures[source]) return;
        // Enumeration can race an unplug. Retry the system default once, not a permission denial.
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
    } catch (error) {
      if (this.isLeft() || revision !== this.captures[source]) return;
      this.report(error instanceof Error ? error : new Error("Media capture failed."));
      throw error;
    } finally {
      if (revision === this.captures[source]) this.pendingCaptures.delete(source);
    }
  }

  private installCapture(source: MediaSource, stream: MediaStream) {
    const track = stream
      .getTracks()
      .find((item) => item.kind === (source === "microphone" ? "audio" : "video"));
    for (const item of stream.getTracks()) {
      if (item !== track) item.stop();
    }
    if (!track) throw new Error("Capture returned no media track.");
    if (track.kind === "video" && "contentHint" in track) {
      try {
        track.contentHint = source === "screen" ? "detail" : "motion";
      } catch {
        // Some capture implementations expose a read-only content hint.
      }
    }
    this.state.local[source].track?.stop();
    this.detach(source);
    this.setLocal(source, { intended: true, track, published: false });
    track.addEventListener("ended", () => {
      if (this.state.local[source].track !== track) return;
      if (source !== "screen" && this.state.local[source].intended && !this.left) {
        this.detach(source);
        this.setLocal(source, { track: null, published: false });
        void this.schedule();
        void this.capture(source).catch(() => undefined);
        return;
      }
      this.setLocal(source, { intended: false });
      this.stopCapture(source);
      void this.schedule();
    });
    // A source that stops emitting can expire at the SFU after 30 seconds.
    // Withdraw now and create a new publication on unmute, never reuse an expired MID.
    track.addEventListener("mute", () => {
      if (this.state.local[source].track !== track) return;
      this.detach(source);
      void this.schedule();
    });
    track.addEventListener("unmute", () => {
      if (this.state.local[source].track !== track) return;
      void this.schedule();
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
    const slot = this.send?.tracks.get(source);
    if (!slot) return;
    // A detached sender must be republished, not retained empty when demand returns.
    slot.closing = true;
    // Do not disable capture: the intended local preview must remain live.
    void slot.transceiver.sender.replaceTrack(null).catch(() => {
      if (!this.left) void this.reconnect();
    });
  }

  private schedule(): Promise<void> {
    const scheduledGeneration = this.generation;
    this.queue = this.queue.then(async () => {
      if (this.isLeft() || scheduledGeneration !== this.generation) return;
      const generation = this.generation;
      try {
        await this.reconcile();
      } catch (error) {
        if (!this.isLeft() && generation === this.generation) {
          this.report(error instanceof Error ? error : new Error("Media connection failed."));
          this.resetConnections();
          this.retry();
        }
      }
    });
    return this.queue;
  }

  private report(error: Error) {
    this.state = {
      ...this.state,
      connection: "error",
      error: error.message,
    };
    this.emit();
  }

  private retry() {
    if (this.left || this.retryTimer || this.retries >= 3) return;
    this.retryTimer = setTimeout(
      () => {
        this.retryTimer = undefined;
        void this.schedule();
      },
      1000 * 2 ** this.retries++,
    );
  }

  /** Explicit retry after the bounded automatic attempts have failed. */
  reconnect() {
    this.iceServersFetchedAt = 0;
    this.iceRetryAt = 0;
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.retries = 0;
    this.resetConnections();
    return this.schedule();
  }

  private newConnection(direction: MediaDirection): Connection {
    const pc = this.environment.createPeerConnection(this.iceServers);
    const connection: Connection = {
      pc,
      direction,
      generation: ++this.attempts[direction],
      disposed: false,
      queue: Promise.resolve(),
      tracks: new Map<string, MediaSlot>(),
    };
    const changed = () => {
      if (!this.current(connection)) return;
      if (pc.connectionState === "failed" || pc.iceConnectionState === "failed") {
        this.recoverConnection(connection, new Error(`${direction} media connection lost.`));
      }
    };
    pc.addEventListener("connectionstatechange", changed);
    pc.addEventListener("iceconnectionstatechange", changed);
    return connection;
  }

  private current(connection: Connection) {
    return (
      !this.left &&
      !connection.disposed &&
      connection.generation === this.attempts[connection.direction] &&
      connection.pc.connectionState !== "closed"
    );
  }

  private async allocate(connection: Connection) {
    if (connection.sessionId) return connection.sessionId;
    const result = await this.signaling.createSession(connection.direction, connection.generation);
    connection.sessionId = result.sessionId;
    if (!this.current(connection)) {
      await this.signaling.discardSession(result.sessionId);
      throw new Error("Superseded media connection.");
    }
    return result.sessionId;
  }

  private async dispose(connection: Connection) {
    if (connection.disposed) return;
    connection.disposed = true;
    connection.pc.close();
    const id = connection.sessionId;
    if (!id) return;
    await this.signaling.discardSession(id);
  }

  private resetConnections() {
    this.clearIdleTimers();
    this.demandDirty = true;
    ++this.demandVersion;
    ++this.generation;
    // An abandoned HTTP exchange must not hold a replacement connection's queue.
    this.queue = Promise.resolve();
    clearTimeout(this.closureTimer);
    this.closureTimer = undefined;
    for (const connection of [this.send, this.receive]) {
      if (connection) void this.dispose(connection).catch(() => undefined);
    }
    this.send = undefined;
    this.receive = undefined;
    for (const source of sources) this.setLocal(source, { published: false });
    this.state.remote = [];
    this.emit();
  }

  private recoverConnection(connection: Connection, error: Error) {
    if (!this.current(connection)) return;
    this.clearIdleTimers();
    ++this.attempts[connection.direction];
    void this.dispose(connection).catch(() => undefined);
    if (connection.direction === "send") {
      this.send = undefined;
      for (const source of sources) this.setLocal(source, { published: false });
    } else {
      this.demandDirty = true;
      ++this.demandVersion;
      this.receive = undefined;
      this.state.remote = [];
    }
    // A receive allocation/ICE failure must not tear down healthy publications,
    // since that would also break the other participants' receiving connections.
    this.report(error);
    this.retry();
  }

  private async reconcile() {
    if (!this.transport) return;
    const generation = this.generation;
    await this.ensureFreshIceServers();
    if (this.isLeft() || generation !== this.generation) return;
    // This write must finish before any source can be subscribed.
    if (this.demandDirty) await this.heartbeat();
    if (this.isLeft() || generation !== this.generation) return;
    if (!this.send && sources.some((source) => this.wantsSource(source))) {
      this.send = this.newConnection("send");
    }
    const desiredPublications = () =>
      new Map(
        this.publications
          .filter((publication) =>
            this.receiverDemand.some(
              (demand) =>
                demand.participantId === publication.participantId &&
                demand.source === publication.source,
            ),
          )
          .map((publication) => [publicationKey(publication), publication]),
      );
    const desired = desiredPublications();
    if (!this.receive && desired.size) {
      this.receive = this.newConnection("receive");
    }
    const send = this.send;
    const receive = this.receive;
    const operations: { connection: Connection; work: () => Promise<void> }[] = [];
    if (send) operations.push({ connection: send, work: () => this.reconcileSend(send) });
    if (receive)
      operations.push({
        connection: receive,
        work: () => this.reconcileReceive(receive, desired),
      });
    const results = await Promise.all(
      operations.map(async ({ connection, work }) => {
        try {
          await this.serialize(connection, work);
          return true;
        } catch (error) {
          this.recoverConnection(
            connection,
            error instanceof Error ? error : new Error("Media connection failed."),
          );
          return false;
        }
      }),
    );
    if (this.isLeft() || generation !== this.generation) return;
    if (results.includes(false)) return;
    this.retries = 0;
    this.state.connection =
      this.send?.tracks.size || this.receive?.tracks.size ? "connected" : "idle";
    this.state.error = null;
    this.updateIdleTimer("send");
    this.updateIdleTimer("receive");
    this.emit();
  }

  private scheduleIceRefresh(delay: number) {
    clearTimeout(this.iceRefreshTimer);
    if (this.left || !this.transport?.getIceServers || this.iceServers?.length === 0) return;
    this.iceRefreshTimer = setTimeout(() => {
      this.iceRefreshTimer = undefined;
      void this.schedule();
    }, delay);
  }

  private async ensureFreshIceServers() {
    if (this.left || !this.transport?.getIceServers || this.iceServers?.length === 0) return;
    const fresh =
      this.iceServersFetchedAt !== 0 && Date.now() - this.iceServersFetchedAt < iceRefreshAgeMs;
    if (fresh || Date.now() < this.iceRetryAt) return;
    if (
      !this.iceServers &&
      !sources.some((source) => this.wantsSource(source)) &&
      !this.publications.some((publication) =>
        this.receiverDemand.some(
          (demand) => publicationKey(demand) === publicationKey(publication),
        ),
      )
    )
      return;
    if (this.iceRefresh) return this.iceRefresh;
    this.iceRefresh = this.refreshIceServers();
    try {
      await this.iceRefresh;
    } finally {
      this.iceRefresh = undefined;
    }
  }

  private async refreshIceServers() {
    const fetchedAt = Date.now();
    try {
      const servers = await this.signaling.getIceServers!();
      if (this.isLeft()) return;
      this.iceServers = servers;
      this.iceServersFetchedAt = fetchedAt;
      this.iceRetryAt = 0;
      this.scheduleIceRefresh(Math.max(0, iceRefreshAgeMs - (Date.now() - fetchedAt)));
      // Rotation revokes the credential shared by both directions. Replace both,
      // preserving captures and reconciling the latest source and receiver demand.
      if (this.send || this.receive) {
        this.resetConnections();
        void this.schedule();
      }
    } catch {
      // Keep healthy peers on issuance failure and retry well before the 12-hour expiry.
      this.iceRetryAt = Date.now() + 60_000;
      this.scheduleIceRefresh(60_000);
    }
  }

  private clearIdleTimers() {
    for (const direction of ["send", "receive"] as const) {
      clearTimeout(this.idleTimers[direction]);
      delete this.idleTimers[direction];
    }
  }

  private isIdle(connection: Connection) {
    return (
      this[connection.direction] === connection &&
      connection.tracks.size === 0 &&
      (connection.direction === "send"
        ? !sources.some((source) => this.wantsSource(source))
        : !this.publications.some((publication) =>
            this.receiverDemand.some(
              (demand) => publicationKey(demand) === publicationKey(publication),
            ),
          ))
    );
  }

  private updateIdleTimer(direction: MediaDirection) {
    const connection = this[direction];
    if (!connection || !this.isIdle(connection)) {
      clearTimeout(this.idleTimers[direction]);
      delete this.idleTimers[direction];
      return;
    }
    if (this.idleTimers[direction]) return;
    this.idleTimers[direction] = setTimeout(() => {
      delete this.idleTimers[direction];
      if (!this.isIdle(connection)) return;
      this[direction] = undefined;
      if (direction === "receive") {
        this.demandDirty = true;
        ++this.demandVersion;
      }
      void this.dispose(connection).catch(() => undefined);
      if (direction === "receive" && this.receiverDemand.length > 0) void this.schedule();
      this.state.connection =
        this.send?.tracks.size || this.receive?.tracks.size ? "connected" : "idle";
      this.emit();
    }, 15_000);
  }

  private wantsSource(source: MediaSource) {
    const local = this.state.local[source];
    return (
      local.intended &&
      local.track?.readyState === "live" &&
      !local.track.muted &&
      this.hasDemand(source)
    );
  }

  private serialize(connection: Connection, operation: () => Promise<void>) {
    const result = connection.queue.then(async () => {
      if (this.current(connection)) await operation();
    });
    connection.queue = result.catch(() => undefined);
    return result;
  }

  private async closeSlots(connection: Connection, keys: string[]) {
    const slots = keys.flatMap((key) => {
      const slot = connection.tracks.get(key);
      return slot ? [{ key, slot }] : [];
    });
    const detachments = [];
    for (const { slot } of slots) {
      slot.closing = true;
      if (connection.direction === "send")
        detachments.push(slot.transceiver.sender.replaceTrack(null));
      else slot.transceiver.receiver.track.enabled = false;
    }
    const remote = this.state.remote.filter(
      (item) => !slots.some(({ slot }) => slot.publication?.id === item.publication.id),
    );
    if (remote.length !== this.state.remote.length) {
      this.state.remote = remote;
      this.emit();
    }
    await Promise.all(detachments);
    if (!connection.sessionId || !this.current(connection)) return;
    const ready = slots.filter(({ slot }) => !slot.retryAt || slot.retryAt <= Date.now());
    for (let index = 0; index < ready.length; index += 48) {
      const batch = ready.slice(index, index + 48);
      const result = await this.signaling.closeTracks(connection.sessionId, {
        tracks: batch.map(({ slot }) => ({ mid: slot.mid })),
        force: true,
      });
      if (!this.current(connection)) return;
      if (result.status !== "closed" || !result.canReopen) {
        const delay = Math.max(100, result.retryAfterMs);
        for (const { slot } of batch) slot.retryAt = Date.now() + delay;
        this.retryClosure(delay);
      } else {
        for (const { key, slot } of batch) {
          if (connection.direction === "send") slot.transceiver.stop();
          connection.tracks.delete(key);
        }
      }
    }
  }

  private retryClosure(delay: number) {
    const due = Date.now() + delay;
    if (this.closureTimer && this.closureDue <= due) return;
    clearTimeout(this.closureTimer);
    this.closureDue = due;
    this.closureTimer = setTimeout(() => {
      this.closureTimer = undefined;
      void this.schedule();
    }, delay);
  }

  private async reconcileSend(connection: Connection) {
    const toClose = sources.filter((source) => {
      const slot = connection.tracks.get(source);
      const track = this.state.local[source].track;
      return slot && (slot.closing || !this.wantsSource(source) || slot.capture !== track);
    });
    if (toClose.length) {
      await this.closeSlots(connection, toClose);
      for (const source of toClose) this.setLocal(source, { published: false });
    }
    if (!this.current(connection)) return;
    const toPublish = sources.flatMap((source) => {
      const track = this.state.local[source].track;
      return this.wantsSource(source) && track && !connection.tracks.has(source)
        ? [{ source, track }]
        : [];
    });
    if (toPublish.length) await this.publish(connection, toPublish);
  }

  private async publish(
    connection: Connection,
    entries: { source: MediaSource; track: MediaStreamTrack }[],
  ) {
    this.state.connection = "connecting";
    this.emit();
    const batch = entries.map((entry) => ({
      ...entry,
      transceiver: connection.pc.addTransceiver(entry.track, {
        direction: "sendonly",
        sendEncodings:
          entry.source === "camera"
            ? [
                {
                  rid: "l",
                  maxBitrate: 150_000,
                  maxFramerate: 15,
                  scaleResolutionDownBy: 4,
                  active: true,
                },
                this.cameraHighEncoding(),
              ]
            : [this.encoding(entry.source)],
      }),
    }));
    const description = await localDescription(connection.pc, "offer");
    const unwanted = () =>
      entries.some(
        ({ source, track }) =>
          !this.wantsSource(source) || this.state.local[source].track !== track,
      );
    const rollback = async () => {
      await connection.pc.setLocalDescription({ type: "rollback" });
      for (const { transceiver } of batch) transceiver.stop();
      if (sources.some((source) => this.wantsSource(source))) void this.schedule();
    };
    if (!this.current(connection)) return;
    if (unwanted()) {
      await rollback();
      return;
    }
    const publications = batch.map(({ source, track, transceiver }) => {
      const mid = transceiver.mid;
      if (!mid)
        throw new Error(
          `Missing publication MID (source=${source}, direction=${transceiver.direction}, currentDirection=${transceiver.currentDirection}, signaling=${connection.pc.signalingState}).`,
        );
      return { source, track, transceiver, mid };
    });
    const id = await this.allocate(connection);
    if (!this.current(connection)) return;
    if (unwanted()) {
      await rollback();
      return;
    }
    const tracks = publications.map(({ source, track, transceiver, mid }) => {
      connection.tracks.set(source, { mid, transceiver, capture: track });
      return { location: "local" as const, mid, source };
    });
    const response = await this.signaling.addTracks(id, {
      sessionDescription: description,
      tracks,
    });
    for (const { source, mid } of publications) {
      const slot = connection.tracks.get(source);
      if (slot) slot.id = response.tracks?.find((item) => item.mid === mid)?.id;
    }
    if (!this.current(connection)) {
      await this.signaling.discardSession(id);
      return;
    }
    await applyExchange(
      connection.pc,
      id,
      response,
      this.signaling,
      () => this.current(connection),
      { opusDtx: true, localDescription: description },
    );
    if (!this.current(connection)) return;
    for (const { source, track } of entries) {
      if (this.wantsSource(source) && this.state.local[source].track === track)
        this.setLocal(source, { published: true });
    }
  }

  private async reconcileReceive(connection: Connection, desired: Map<string, RemotePublication>) {
    const toClose = [...connection.tracks].flatMap(([key, slot]) =>
      slot.closing || desired.get(key)?.id !== slot.publication?.id ? [key] : [],
    );
    if (toClose.length) await this.closeSlots(connection, toClose);
    if (!this.current(connection)) return;
    for (const [key, slot] of connection.tracks) {
      if (!slot.publication || slot.publication.source !== "camera" || slot.closing) continue;
      if (
        desired.get(key)?.id !== slot.publication.id ||
        !connection.sessionId ||
        (slot.qualityRetryAt ?? 0) > Date.now()
      )
        continue;
      const quality = this.wantedQuality(slot.publication);
      if (slot.quality === quality) continue;
      try {
        await this.signaling.setQuality(connection.sessionId, [{ mid: slot.mid, quality }]);
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- Visibility can withdraw the slot while the switch is in flight.
        if (this.current(connection) && !slot.closing) {
          slot.quality = quality;
          slot.qualityRetryAt = undefined;
          slot.qualityRetries = 0;
        }
      } catch {
        // Layer selection must never interrupt the existing playing subscription.
        const delay = 1000 * 2 ** Math.min(slot.qualityRetries ?? 0, 3);
        slot.qualityRetries = (slot.qualityRetries ?? 0) + 1;
        slot.qualityRetryAt = Date.now() + delay;
        if (slot.qualityRetries <= 3) this.retryClosure(delay);
      }
      if (!this.current(connection)) return;
    }
    const publications = [...desired].flatMap(([key, publication]) =>
      this.publications.some((item) => item.id === publication.id) &&
      this.receiverDemand.some((item) => publicationKey(item) === key) &&
      !connection.tracks.has(key)
        ? [publication]
        : [],
    );
    for (let index = 0; index < publications.length; index += 48) {
      const batch = publications
        .slice(index, index + 48)
        .filter(
          (publication) =>
            this.publications.some((item) => item.id === publication.id) &&
            this.receiverDemand.some(
              (item) => publicationKey(item) === publicationKey(publication),
            ),
        );
      if (batch.length) await this.pull(connection, batch);
      if (!this.current(connection)) return;
    }
  }

  private async pull(connection: Connection, publications: RemotePublication[]) {
    const id = await this.allocate(connection);
    if (!this.current(connection)) return;
    publications = publications.filter(
      (publication) =>
        this.publications.some((item) => item.id === publication.id) &&
        this.receiverDemand.some((item) => publicationKey(item) === publicationKey(publication)),
    );
    if (!publications.length) return;
    const qualities = new Map(
      publications
        .filter((publication) => publication.source === "camera")
        .map((publication) => [publication.id, this.wantedQuality(publication)]),
    );
    let response;
    try {
      response = await this.signaling.addTracks(id, {
        tracks: publications.map((publication) => {
          if (publication.source === "camera")
            return {
              location: "remote" as const,
              trackId: publication.id,
              quality: qualities.get(publication.id),
            };
          return { location: "remote" as const, trackId: publication.id };
        }),
      });
    } catch (error) {
      if (!(error instanceof PublicationChangedError) || !this.current(connection)) throw error;
      // Refresh controller discovery synchronously, not only through a later React effect.
      void this.setSubscriptions(this.receiverDemand, error.publications);
      return;
    }
    if (!this.current(connection)) {
      await this.signaling.discardSession(id);
      return;
    }
    if (response.tracks?.length !== publications.length)
      throw new Error("Missing subscription tracks.");
    const mappings = response.tracks.map((track, index) => {
      if (!track.mid || track.errorCode) throw new Error("Missing subscription MID.");
      return { mid: track.mid, publication: publications[index]! };
    });
    // Install the mapping before applying SDP, since setRemoteDescription emits track.
    const received = (event: RTCTrackEvent) => {
      if (!this.current(connection)) return;
      const mapping = mappings.find((item) => item.mid === event.transceiver.mid);
      if (!mapping) return;
      const { mid, publication } = mapping;
      connection.tracks.set(publicationKey(publication), {
        mid,
        transceiver: event.transceiver,
        publication,
        quality: qualities.get(publication.id),
      });
      this.acceptRemoteTrack(connection, publication, event.track);
    };
    connection.pc.addEventListener("track", received);
    try {
      await applyExchange(connection.pc, id, response, this.signaling, () =>
        this.current(connection),
      );
    } finally {
      connection.pc.removeEventListener("track", received);
    }
    if (!this.current(connection)) return;
    for (const { mid, publication } of mappings) {
      const transceiver = connection.pc.getTransceivers().find((item) => item.mid === mid);
      if (!transceiver) throw new Error("Missing receiving transceiver.");
      connection.tracks.set(publicationKey(publication), {
        mid,
        transceiver,
        publication,
        quality: qualities.get(publication.id),
      });
      // The SFU can reuse a transceiver and its disabled receiver track without another
      // track event. Restore playback only after this subscription's SDP exchange.
      this.acceptRemoteTrack(connection, publication, transceiver.receiver.track);
    }
  }

  private wantedQuality(publication: RemotePublication): CameraQuality {
    return (
      this.receiverDemand.find((item) => publicationKey(item) === publicationKey(publication))
        ?.quality ?? "high"
    );
  }

  private acceptRemoteTrack(
    connection: Connection,
    publication: RemotePublication,
    track: MediaStreamTrack,
  ) {
    if (!this.current(connection)) return;
    const wanted =
      this.receiverDemand.some((item) => publicationKey(item) === publicationKey(publication)) &&
      this.publications.some((item) => item.id === publication.id);
    track.enabled = wanted;
    if (!wanted) return;
    this.state.remote = [
      ...this.state.remote.filter((item) => item.publication.id !== publication.id),
      { publication, track },
    ];
    this.emit();
  }

  async leave() {
    if (this.left) return;
    this.left = true;
    this.clearIdleTimers();
    ++this.deviceScan;
    this.environment.devices.removeEventListener("devicechange", this.deviceChanged);
    clearTimeout(this.retryTimer);
    clearTimeout(this.closureTimer);
    clearTimeout(this.iceRefreshTimer);
    const connections = [this.send, this.receive].filter((connection) => connection !== undefined);
    ++this.generation;
    for (const source of sources) {
      this.setLocal(source, { intended: false });
      this.stopCapture(source);
    }
    this.send = undefined;
    this.receive = undefined;
    this.state.remote = [];
    this.state.connection = "left";
    this.emit();
    await Promise.allSettled([
      ...(this.transport ? [this.signaling.setReceiverDemand([])] : []),
      ...connections.map((connection) => this.dispose(connection)),
    ]);
  }
}
