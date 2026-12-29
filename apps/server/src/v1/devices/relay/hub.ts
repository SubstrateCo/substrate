import {
  deviceTunnelFrame,
  tunnelLimits,
  type DeviceTunnelFrame,
} from "@substrate/contracts/device-api";

import type { RelayCluster, RelayClusterMessage, RelayResponseFrame } from "./valkey";
import { z } from "zod";

export interface TunnelSocket {
  send(data: string): void;
  close(code: number, reason: string): void;
}
interface LocalPending {
  kind: "local";
  contentType: string;
  resolve(value: Response): void;
  reject(reason: Error): void;
  controller?: ReadableStreamDefaultController<Uint8Array>;
  bytes: number;
  cleanup(): void;
}
interface ForwardedPending {
  kind: "forwarded";
  replyTo: string;
  headSent: boolean;
  bytes: number;
  cleanup(): void;
}
type TunnelPending = LocalPending | ForwardedPending;

interface RemotePending {
  deviceId: string;
  ownerInstanceId: string;
  contentType: string;
  resolve(value: Response): void;
  reject(reason: Error): void;
  controller?: ReadableStreamDefaultController<Uint8Array>;
  bytes: number;
  cleanup(): void;
}

export interface RelayTunnel {
  id: string;
  deviceId: string;
  runtimeEpoch: number;
  socket: TunnelSocket;
  pending: Map<string, TunnelPending>;
  timer: ReturnType<typeof setInterval>;
  alive: boolean;
  expiry: ReturnType<typeof setTimeout>;
  abort: AbortController;
  reading: number;
  claimed: Promise<void>;
}

const offline = () => new Error("DEVICE_OFFLINE");

function responseContentType(path: string): string {
  return new URL(path, "http://device.invalid").pathname === "/v1/events"
    ? "text/event-stream"
    : "application/json";
}

function createResponseStream(
  frame: Extract<RelayResponseFrame, { type: "response-head" }>,
  contentType: string,
  onStart: (controller: ReadableStreamDefaultController<Uint8Array>) => void,
  onCancel: () => void,
): Response {
  const body = new ReadableStream<Uint8Array>(
    {
      start: onStart,
      cancel: onCancel,
    },
    { highWaterMark: tunnelLimits.bufferedBytes, size: (chunk) => chunk?.byteLength ?? 0 },
  );
  return new Response([204, 205, 304].includes(frame.status) ? null : body, {
    status: frame.status,
    headers: {
      ...frame.headers,
      "content-type": contentType,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

async function readBoundedRequestBody(
  request: Request,
  abortSignals: AbortSignal[],
): Promise<{ ok: true; body?: string } | { ok: false; status: 413 | 503; error: string }> {
  const reader = request.body?.getReader();
  const signal = AbortSignal.any([...abortSignals, AbortSignal.timeout(30_000)]);
  const cancelBody = () => {
    void reader?.cancel().catch(() => {});
  };
  signal.addEventListener("abort", cancelBody, { once: true });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    signal.throwIfAborted();
    if (reader) {
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        size += next.value.byteLength;
        if (size > tunnelLimits.requestBytes) {
          await reader.cancel();
          return { ok: false, status: 413, error: "LIMIT_EXCEEDED" };
        }
        chunks.push(next.value);
      }
    }
    signal.throwIfAborted();
    return {
      ok: true,
      body: size ? Buffer.concat(chunks).toString("base64") : undefined,
    };
  } catch {
    return { ok: false, status: 503, error: "DEVICE_OFFLINE" };
  } finally {
    signal.removeEventListener("abort", cancelBody);
    reader?.releaseLock();
  }
}

/**
 * Manages live outbound device tunnels with local fast-path proxying and optional
 * Valkey-backed cross-replica routing and invalidation.
 */
export class DeviceRelayHub {
  private readonly tunnels = new Map<string, RelayTunnel>();
  private readonly remotePending = new Map<string, RemotePending>();
  private readonly remoteReading = new Map<string, number>();
  private readonly shutdownAbort = new AbortController();
  private readonly cluster?: RelayCluster;
  generation = 0;

  constructor(options: { cluster?: RelayCluster } = {}) {
    this.cluster = options.cluster;
  }

  async start() {
    if (!this.cluster) return;
    await this.cluster.start({
      onMessage: (message) => this.handleClusterMessage(message),
      onAvailabilityChange: (available) => this.handleClusterAvailability(available),
    });
  }

  async stop() {
    this.shutdown();
    await this.cluster?.stop();
  }

  /** Synchronous local check used by unit tests; prefer `isConnected` or `connectedDevices` across replicas. */
  connected(deviceId: string) {
    return this.tunnels.has(deviceId);
  }

  async isConnected(deviceId: string, runtimeEpoch?: number): Promise<boolean> {
    const local = this.tunnels.get(deviceId);
    if (local && (runtimeEpoch === undefined || local.runtimeEpoch === runtimeEpoch)) return true;
    if (!this.cluster?.available()) return false;
    try {
      const owner = await this.cluster.getOwner(deviceId);
      if (!owner) return false;
      if (owner.instanceId === this.cluster.instanceId) return false;
      return runtimeEpoch === undefined || owner.runtimeEpoch === runtimeEpoch;
    } catch {
      return false;
    }
  }

  async connectedDevices(
    devices: ReadonlyArray<{ deviceId: string; runtimeEpoch: number }>,
  ): Promise<Set<string>> {
    const connected = new Set<string>();
    const remoteCheck: Array<{ deviceId: string; runtimeEpoch: number }> = [];
    for (const device of devices) {
      const local = this.tunnels.get(device.deviceId);
      if (local && local.runtimeEpoch === device.runtimeEpoch) connected.add(device.deviceId);
      else remoteCheck.push(device);
    }
    if (remoteCheck.length === 0 || !this.cluster?.available()) return connected;
    try {
      const owners = await this.cluster.getOwners(remoteCheck.map((device) => device.deviceId));
      for (const device of remoteCheck) {
        const owner = owners.get(device.deviceId);
        if (
          owner &&
          owner.instanceId !== this.cluster.instanceId &&
          owner.runtimeEpoch === device.runtimeEpoch
        )
          connected.add(device.deviceId);
      }
    } catch {
      // Fall back to local connections if Valkey is briefly unavailable.
    }
    return connected;
  }

  open(
    deviceId: string,
    runtimeEpoch: number,
    generation: number,
    socket: TunnelSocket,
    expiresAt = Date.now() + 15 * 60_000,
  ) {
    if (generation !== this.generation || this.shutdownAbort.signal.aborted) {
      socket.close(4003, "Device authority changed");
      return;
    }
    this.disconnect(deviceId);
    const id = crypto.randomUUID();
    const tunnel: RelayTunnel = {
      id,
      deviceId,
      runtimeEpoch,
      socket,
      pending: new Map<string, TunnelPending>(),
      alive: true,
      abort: new AbortController(),
      reading: 0,
      claimed: Promise.resolve(),
      expiry: setTimeout(() => this.close(tunnel), Math.max(1, expiresAt - Date.now())),
      timer: setInterval(() => {
        if (!tunnel.alive) {
          this.close(tunnel);
          return;
        }
        tunnel.alive = false;
        this.send(tunnel, { type: "ping" });
      }, 20_000),
    };
    tunnel.timer.unref();
    tunnel.expiry.unref();
    this.tunnels.set(deviceId, tunnel);
    if (this.cluster) {
      const cluster = this.cluster;
      tunnel.claimed = cluster
        .claim(deviceId, runtimeEpoch, id)
        .then(() => {
          if (this.tunnels.get(deviceId) !== tunnel)
            return cluster.release(deviceId, runtimeEpoch, id).catch(() => {});
        })
        .catch(() => {});
    }
    return tunnel;
  }

  invalidate(deviceId: string) {
    this.invalidateLocal(deviceId);
    if (this.cluster) {
      void this.cluster.clearOwner(deviceId).catch(() => {});
      void this.cluster
        .publishControl({
          type: "invalidate",
          originInstanceId: this.cluster.instanceId,
          deviceId,
        })
        .catch(() => {});
    }
  }

  private invalidateLocal(deviceId: string) {
    this.generation++;
    this.disconnect(deviceId);
    for (const [id, pending] of this.remotePending) {
      if (pending.deviceId === deviceId) this.failRemote(id, pending, offline());
    }
  }

  disconnect(deviceId: string) {
    const tunnel = this.tunnels.get(deviceId);
    if (tunnel) this.close(tunnel);
  }

  close(tunnel: RelayTunnel) {
    const wasCurrent = this.tunnels.get(tunnel.deviceId) === tunnel;
    if (wasCurrent) this.tunnels.delete(tunnel.deviceId);
    clearInterval(tunnel.timer);
    clearTimeout(tunnel.expiry);
    tunnel.abort.abort();
    for (const [id, pending] of tunnel.pending)
      this.failTunnelPending(tunnel, id, pending, offline());
    tunnel.socket.close(4001, "Device tunnel closed");
    if (wasCurrent && this.cluster) {
      void this.cluster.release(tunnel.deviceId, tunnel.runtimeEpoch, tunnel.id).catch(() => {});
    }
  }

  private send(tunnel: RelayTunnel, frame: DeviceTunnelFrame) {
    try {
      tunnel.socket.send(JSON.stringify(frame));
    } catch {
      this.close(tunnel);
    }
  }

  private publishRemoteFrame(
    replyTo: string,
    deviceId: string,
    frame: RelayResponseFrame,
    onFailure?: () => void,
  ) {
    if (!this.cluster) return;
    void this.cluster
      .publishToInstance(replyTo, { type: "proxy-response", deviceId, frame })
      .catch(() => {
        onFailure?.();
      });
  }

  private failTunnelPending(tunnel: RelayTunnel, id: string, pending: TunnelPending, error: Error) {
    tunnel.pending.delete(id);
    pending.cleanup();
    if (pending.kind === "local") {
      pending.controller?.error(error);
      pending.reject(error);
      return;
    }
    const code =
      error.message === "LIMIT_EXCEEDED" || error.message === "REQUEST_FAILED"
        ? error.message
        : "DEVICE_OFFLINE";
    this.publishRemoteFrame(pending.replyTo, tunnel.deviceId, { type: "error", id, code });
  }

  private failRemote(id: string, pending: RemotePending, error: Error) {
    this.remotePending.delete(id);
    pending.cleanup();
    pending.controller?.error(error);
    pending.reject(error);
  }

  private handleClusterAvailability(available: boolean) {
    if (!available) {
      for (const [id, pending] of this.remotePending) this.failRemote(id, pending, offline());
      for (const tunnel of this.tunnels.values()) {
        for (const [id, pending] of tunnel.pending) {
          if (pending.kind === "forwarded") {
            tunnel.pending.delete(id);
            pending.cleanup();
            this.send(tunnel, { type: "cancel", id });
          }
        }
      }
      return;
    }
    if (!this.cluster) return;
    const cluster = this.cluster;
    for (const tunnel of this.tunnels.values()) {
      tunnel.claimed = cluster
        .claim(tunnel.deviceId, tunnel.runtimeEpoch, tunnel.id)
        .then(() => {
          if (this.tunnels.get(tunnel.deviceId) !== tunnel)
            return cluster.release(tunnel.deviceId, tunnel.runtimeEpoch, tunnel.id).catch(() => {});
        })
        .catch(() => {});
    }
  }

  private handleClusterMessage(message: RelayClusterMessage) {
    if (message.type === "invalidate") {
      if (message.originInstanceId === this.cluster?.instanceId) return;
      this.invalidateLocal(message.deviceId);
      return;
    }
    if (message.type === "supersede") {
      if (message.originInstanceId === this.cluster?.instanceId) return;
      const existing = this.tunnels.get(message.deviceId);
      if (!existing || existing.id === message.tunnelId || !this.cluster) return;
      const cluster = this.cluster;
      void cluster
        .getOwner(message.deviceId)
        .then((owner) => {
          const current = this.tunnels.get(message.deviceId);
          if (current === existing && owner && owner.tunnelId !== existing.id) {
            this.close(existing);
          }
        })
        .catch(() => {});
      return;
    }
    if (message.type === "proxy-request") {
      this.handleRemoteProxyRequest(message);
      return;
    }
    if (message.type === "proxy-cancel") {
      const tunnel = this.tunnels.get(message.deviceId);
      const pending = tunnel?.pending.get(message.id);
      if (tunnel && pending?.kind === "forwarded") {
        tunnel.pending.delete(message.id);
        pending.cleanup();
        this.send(tunnel, { type: "cancel", id: message.id });
      }
      return;
    }
    this.handleRemoteProxyResponse(message);
  }

  private handleRemoteProxyRequest(
    message: Extract<RelayClusterMessage, { type: "proxy-request" }>,
  ) {
    const tunnel = this.tunnels.get(message.deviceId);
    if (!tunnel || tunnel.runtimeEpoch !== message.runtimeEpoch) {
      this.publishRemoteFrame(message.replyTo, message.deviceId, {
        type: "error",
        id: message.frame.id,
        code: "DEVICE_OFFLINE",
      });
      return;
    }
    if (tunnel.pending.size + tunnel.reading >= tunnelLimits.concurrentRequests) {
      this.publishRemoteFrame(message.replyTo, message.deviceId, {
        type: "error",
        id: message.frame.id,
        code: "LIMIT_EXCEEDED",
      });
      return;
    }
    const id = message.frame.id;
    const timer = setTimeout(() => {
      const active = tunnel.pending.get(id);
      if (active?.kind === "forwarded" && !active.headSent) {
        this.send(tunnel, { type: "cancel", id });
        this.failTunnelPending(tunnel, id, active, offline());
      }
    }, 35_000);
    timer.unref();
    tunnel.pending.set(id, {
      kind: "forwarded",
      replyTo: message.replyTo,
      headSent: false,
      bytes: 0,
      cleanup: () => clearTimeout(timer),
    });
    this.send(tunnel, message.frame);
  }

  private handleRemoteProxyResponse(
    message: Extract<RelayClusterMessage, { type: "proxy-response" }>,
  ) {
    const frame = message.frame;
    const pending = this.remotePending.get(frame.id);
    if (!pending || pending.deviceId !== message.deviceId) return;
    if (frame.type === "error") {
      this.failRemote(frame.id, pending, new Error(frame.code));
      return;
    }
    if (frame.type === "response-head") {
      if (pending.controller) {
        this.cancelRemoteUpstream(pending.ownerInstanceId, pending.deviceId, frame.id);
        this.failRemote(frame.id, pending, offline());
        return;
      }
      pending.resolve(
        createResponseStream(
          frame,
          pending.contentType,
          (controller) => {
            pending.controller = controller;
          },
          () => {
            this.remotePending.delete(frame.id);
            pending.cleanup();
            this.cancelRemoteUpstream(pending.ownerInstanceId, pending.deviceId, frame.id);
          },
        ),
      );
      return;
    }
    if (frame.type === "response-chunk") {
      const chunk = Buffer.from(frame.body, "base64");
      pending.bytes += chunk.byteLength;
      const exceeded =
        chunk.byteLength > tunnelLimits.chunkBytes || pending.bytes > tunnelLimits.streamBytes;
      if (
        !pending.controller ||
        exceeded ||
        (pending.controller.desiredSize ?? 0) < chunk.byteLength
      ) {
        this.cancelRemoteUpstream(pending.ownerInstanceId, pending.deviceId, frame.id);
        this.failRemote(frame.id, pending, new Error("LIMIT_EXCEEDED"));
        return;
      }
      pending.controller.enqueue(chunk);
      return;
    }
    if (!pending.controller) {
      this.failRemote(frame.id, pending, offline());
      return;
    }
    this.remotePending.delete(frame.id);
    pending.cleanup();
    pending.controller.close();
  }

  private cancelRemoteUpstream(ownerInstanceId: string, deviceId: string, id: string) {
    if (!this.cluster) return;
    void this.cluster
      .publishToInstance(ownerInstanceId, { type: "proxy-cancel", deviceId, id })
      .catch(() => {});
  }

  message(tunnel: RelayTunnel, data: string | ArrayBufferLike | Blob) {
    if (this.tunnels.get(tunnel.deviceId) !== tunnel) return;
    try {
      const raw = z.string().max(tunnelLimits.frameBytes).parse(data);
      if (Buffer.byteLength(raw) > tunnelLimits.frameBytes) throw offline();
      const frame = deviceTunnelFrame.parse(JSON.parse(raw));
      if (frame.type === "pong") {
        tunnel.alive = true;
        if (this.cluster?.available()) {
          void this.cluster.renew(tunnel.deviceId, tunnel.runtimeEpoch, tunnel.id).catch(() => {});
        }
        return;
      }
      if (frame.type === "ping") {
        this.send(tunnel, { type: "pong" });
        return;
      }
      if (frame.type === "request" || frame.type === "cancel") throw offline();
      const pending = tunnel.pending.get(frame.id);
      if (!pending) return;
      if (pending.kind === "forwarded") {
        this.forwardTunnelFrame(tunnel, pending, frame);
        return;
      }
      if (frame.type === "error") {
        this.failTunnelPending(tunnel, frame.id, pending, new Error(frame.code));
        return;
      }
      if (frame.type === "response-head") {
        if (pending.controller) throw offline();
        pending.resolve(
          createResponseStream(
            frame,
            pending.contentType,
            (controller) => {
              pending.controller = controller;
            },
            () => {
              tunnel.pending.delete(frame.id);
              pending.cleanup();
              this.send(tunnel, { type: "cancel", id: frame.id });
            },
          ),
        );
      } else if (frame.type === "response-chunk") {
        const chunk = Buffer.from(frame.body, "base64");
        pending.bytes += chunk.byteLength;
        const exceeded =
          chunk.byteLength > tunnelLimits.chunkBytes || pending.bytes > tunnelLimits.streamBytes;
        if (
          !pending.controller ||
          exceeded ||
          (pending.controller.desiredSize ?? 0) < chunk.byteLength
        ) {
          this.send(tunnel, { type: "cancel", id: frame.id });
          this.failTunnelPending(tunnel, frame.id, pending, new Error("LIMIT_EXCEEDED"));
          return;
        }
        pending.controller.enqueue(chunk);
      } else {
        if (!pending.controller) throw offline();
        tunnel.pending.delete(frame.id);
        pending.cleanup();
        pending.controller.close();
      }
    } catch {
      this.close(tunnel);
    }
  }

  private forwardTunnelFrame(
    tunnel: RelayTunnel,
    pending: ForwardedPending,
    frame: RelayResponseFrame,
  ) {
    const cancelOnPublishFailure = () => {
      if (tunnel.pending.get(frame.id) === pending) {
        tunnel.pending.delete(frame.id);
        pending.cleanup();
      }
      this.send(tunnel, { type: "cancel", id: frame.id });
    };
    if (frame.type === "error") {
      tunnel.pending.delete(frame.id);
      pending.cleanup();
      this.publishRemoteFrame(pending.replyTo, tunnel.deviceId, frame);
      return;
    }
    if (frame.type === "response-head") {
      if (pending.headSent) throw offline();
      pending.headSent = true;
      pending.cleanup();
      this.publishRemoteFrame(pending.replyTo, tunnel.deviceId, frame, cancelOnPublishFailure);
      return;
    }
    if (frame.type === "response-chunk") {
      if (!pending.headSent) throw offline();
      const chunkBytes = Buffer.byteLength(frame.body, "base64");
      pending.bytes += chunkBytes;
      if (chunkBytes > tunnelLimits.chunkBytes || pending.bytes > tunnelLimits.streamBytes) {
        this.send(tunnel, { type: "cancel", id: frame.id });
        this.failTunnelPending(tunnel, frame.id, pending, new Error("LIMIT_EXCEEDED"));
        return;
      }
      this.publishRemoteFrame(pending.replyTo, tunnel.deviceId, frame, cancelOnPublishFailure);
      return;
    }
    if (!pending.headSent) throw offline();
    tunnel.pending.delete(frame.id);
    pending.cleanup();
    this.publishRemoteFrame(pending.replyTo, tunnel.deviceId, frame);
  }

  async proxy(
    deviceId: string,
    runtimeEpoch: number,
    request: Request,
    path: string,
    headers: Record<string, string>,
  ) {
    const local = this.tunnels.get(deviceId);
    if (local && local.runtimeEpoch === runtimeEpoch) {
      return this.proxyLocal(local, request, path, headers);
    }
    if (this.cluster?.available()) {
      return this.proxyRemote(deviceId, runtimeEpoch, request, path, headers);
    }
    return Response.json({ error: "DEVICE_OFFLINE" }, { status: 503 });
  }

  private async proxyLocal(
    tunnel: RelayTunnel,
    request: Request,
    path: string,
    headers: Record<string, string>,
  ) {
    if (tunnel.pending.size + tunnel.reading >= tunnelLimits.concurrentRequests)
      return Response.json({ error: "LIMIT_EXCEEDED" }, { status: 503 });
    tunnel.reading++;
    let bodyResult: Awaited<ReturnType<typeof readBoundedRequestBody>>;
    try {
      bodyResult = await readBoundedRequestBody(request, [request.signal, tunnel.abort.signal]);
    } finally {
      tunnel.reading--;
    }
    if (!bodyResult.ok)
      return Response.json({ error: bodyResult.error }, { status: bodyResult.status });
    if (this.tunnels.get(tunnel.deviceId) !== tunnel)
      return Response.json({ error: "DEVICE_OFFLINE" }, { status: 503 });
    const id = crypto.randomUUID();
    const frame = deviceTunnelFrame.parse({
      type: "request",
      id,
      path,
      method: request.method,
      headers,
      body: bodyResult.body,
    });
    try {
      return await new Promise<Response>((resolve, reject) => {
        const cancel = () => {
          this.send(tunnel, { type: "cancel", id });
          const pending = tunnel.pending.get(id);
          if (pending) this.failTunnelPending(tunnel, id, pending, offline());
        };
        const timer = setTimeout(cancel, 30_000);
        timer.unref();
        const pending: LocalPending = {
          kind: "local",
          contentType: responseContentType(path),
          resolve: (response) => {
            clearTimeout(timer);
            resolve(response);
          },
          reject,
          bytes: 0,
          cleanup: () => {
            clearTimeout(timer);
            request.signal.removeEventListener("abort", cancel);
          },
        };
        tunnel.pending.set(id, pending);
        request.signal.addEventListener("abort", cancel, { once: true });
        if (request.signal.aborted) cancel();
        else this.send(tunnel, frame);
      });
    } catch {
      return Response.json({ error: "DEVICE_OFFLINE" }, { status: 503 });
    }
  }

  private remoteInFlightFor(deviceId: string): number {
    let count = this.remoteReading.get(deviceId) ?? 0;
    for (const pending of this.remotePending.values()) {
      if (pending.deviceId === deviceId) count++;
    }
    return count;
  }

  private async proxyRemote(
    deviceId: string,
    runtimeEpoch: number,
    request: Request,
    path: string,
    headers: Record<string, string>,
  ) {
    const cluster = this.cluster;
    if (!cluster?.available()) return Response.json({ error: "DEVICE_OFFLINE" }, { status: 503 });
    let owner;
    try {
      owner = await cluster.getOwner(deviceId);
    } catch {
      return Response.json({ error: "DEVICE_OFFLINE" }, { status: 503 });
    }
    if (!owner || owner.runtimeEpoch !== runtimeEpoch || owner.instanceId === cluster.instanceId) {
      return Response.json({ error: "DEVICE_OFFLINE" }, { status: 503 });
    }
    if (this.remoteInFlightFor(deviceId) >= tunnelLimits.concurrentRequests) {
      return Response.json({ error: "LIMIT_EXCEEDED" }, { status: 503 });
    }
    this.remoteReading.set(deviceId, (this.remoteReading.get(deviceId) ?? 0) + 1);
    let bodyResult: Awaited<ReturnType<typeof readBoundedRequestBody>>;
    try {
      bodyResult = await readBoundedRequestBody(request, [
        request.signal,
        this.shutdownAbort.signal,
      ]);
    } finally {
      const remaining = (this.remoteReading.get(deviceId) ?? 1) - 1;
      if (remaining <= 0) this.remoteReading.delete(deviceId);
      else this.remoteReading.set(deviceId, remaining);
    }
    if (!bodyResult.ok)
      return Response.json({ error: bodyResult.error }, { status: bodyResult.status });
    if (!cluster.available() || this.shutdownAbort.signal.aborted) {
      return Response.json({ error: "DEVICE_OFFLINE" }, { status: 503 });
    }
    const id = crypto.randomUUID();
    const frame = deviceTunnelFrame.parse({
      type: "request",
      id,
      path,
      method: request.method,
      headers,
      body: bodyResult.body,
    });
    if (frame.type !== "request") {
      return Response.json({ error: "DEVICE_OFFLINE" }, { status: 503 });
    }
    try {
      return await new Promise<Response>((resolve, reject) => {
        const cancel = () => {
          this.cancelRemoteUpstream(owner.instanceId, deviceId, id);
          const pending = this.remotePending.get(id);
          if (pending) this.failRemote(id, pending, offline());
        };
        const timer = setTimeout(cancel, 30_000);
        timer.unref();
        const pending: RemotePending = {
          deviceId,
          ownerInstanceId: owner.instanceId,
          contentType: responseContentType(path),
          resolve: (response) => {
            clearTimeout(timer);
            resolve(response);
          },
          reject,
          bytes: 0,
          cleanup: () => {
            clearTimeout(timer);
            request.signal.removeEventListener("abort", cancel);
          },
        };
        this.remotePending.set(id, pending);
        request.signal.addEventListener("abort", cancel, { once: true });
        if (request.signal.aborted) {
          cancel();
          return;
        }
        void cluster
          .publishToInstance(owner.instanceId, {
            type: "proxy-request",
            replyTo: cluster.instanceId,
            deviceId,
            runtimeEpoch,
            frame,
          })
          .catch(() => {
            const active = this.remotePending.get(id);
            if (active) this.failRemote(id, active, offline());
          });
      });
    } catch (error) {
      if (error instanceof Error && error.message === "LIMIT_EXCEEDED")
        return Response.json({ error: "LIMIT_EXCEEDED" }, { status: 503 });
      return Response.json({ error: "DEVICE_OFFLINE" }, { status: 503 });
    }
  }

  shutdown() {
    this.shutdownAbort.abort();
    for (const tunnel of this.tunnels.values()) this.close(tunnel);
    for (const [id, pending] of this.remotePending) this.failRemote(id, pending, offline());
  }
}
