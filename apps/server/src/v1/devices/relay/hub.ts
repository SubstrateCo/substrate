import {
  deviceTunnelFrame,
  tunnelLimits,
  type DeviceTunnelFrame,
} from "@substrate/contracts/device-api";

import { z } from "zod";

export interface TunnelSocket {
  send(data: string): void;
  close(code: number, reason: string): void;
}
interface Pending {
  contentType: string;
  resolve(value: Response): void;
  reject(reason: Error): void;
  controller?: ReadableStreamDefaultController<Uint8Array>;
  bytes: number;
  cleanup(): void;
}
export interface RelayTunnel {
  deviceId: string;
  runtimeEpoch: number;
  socket: TunnelSocket;
  pending: Map<string, Pending>;
  timer: ReturnType<typeof setInterval>;
  alive: boolean;
  expiry: ReturnType<typeof setTimeout>;
  abort: AbortController;
  reading: number;
}
const offline = () => new Error("DEVICE_OFFLINE");

/** Process-local tunnels are never persisted or inferred from a device heartbeat. */
export class DeviceRelayHub {
  private readonly tunnels = new Map<string, RelayTunnel>();
  generation = 0;
  connected(deviceId: string) {
    return this.tunnels.has(deviceId);
  }
  open(
    deviceId: string,
    runtimeEpoch: number,
    generation: number,
    socket: TunnelSocket,
    expiresAt = Date.now() + 15 * 60_000,
  ) {
    if (generation !== this.generation) {
      socket.close(4003, "Device authority changed");
      return;
    }
    this.disconnect(deviceId);
    const tunnel: RelayTunnel = {
      deviceId,
      runtimeEpoch,
      socket,
      pending: new Map<string, Pending>(),
      alive: true,
      abort: new AbortController(),
      reading: 0,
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
    return tunnel;
  }
  invalidate(deviceId: string) {
    this.generation++;
    this.disconnect(deviceId);
  }
  disconnect(deviceId: string) {
    const tunnel = this.tunnels.get(deviceId);
    if (tunnel) this.close(tunnel);
  }
  close(tunnel: RelayTunnel) {
    if (this.tunnels.get(tunnel.deviceId) === tunnel) this.tunnels.delete(tunnel.deviceId);
    clearInterval(tunnel.timer);
    clearTimeout(tunnel.expiry);
    tunnel.abort.abort();
    for (const [id, pending] of tunnel.pending) this.fail(tunnel, id, pending, offline());
    tunnel.socket.close(4001, "Device tunnel closed");
  }
  private send(tunnel: RelayTunnel, frame: DeviceTunnelFrame) {
    try {
      tunnel.socket.send(JSON.stringify(frame));
    } catch {
      this.close(tunnel);
    }
  }
  private fail(tunnel: RelayTunnel, id: string, pending: Pending, error: Error) {
    tunnel.pending.delete(id);
    pending.cleanup();
    pending.controller?.error(error);
    pending.reject(error);
  }
  message(tunnel: RelayTunnel, data: string | ArrayBufferLike | Blob) {
    if (this.tunnels.get(tunnel.deviceId) !== tunnel) return;
    try {
      const raw = z.string().max(tunnelLimits.frameBytes).parse(data);
      if (Buffer.byteLength(raw) > tunnelLimits.frameBytes) throw offline();
      const frame = deviceTunnelFrame.parse(JSON.parse(raw));
      if (frame.type === "pong") {
        tunnel.alive = true;
        return;
      }
      if (frame.type === "ping") {
        this.send(tunnel, { type: "pong" });
        return;
      }
      if (frame.type === "request" || frame.type === "cancel") throw offline();
      const pending = tunnel.pending.get(frame.id);
      if (!pending) return;
      if (frame.type === "error") {
        this.fail(tunnel, frame.id, pending, new Error(frame.code));
        return;
      }
      if (frame.type === "response-head") {
        if (pending.controller) throw offline();
        const body = new ReadableStream<Uint8Array>(
          {
            start(controller) {
              pending.controller = controller;
            },
            cancel: () => {
              tunnel.pending.delete(frame.id);
              pending.cleanup();
              this.send(tunnel, { type: "cancel", id: frame.id });
            },
          },
          { highWaterMark: tunnelLimits.bufferedBytes, size: (chunk) => chunk?.byteLength ?? 0 },
        );
        pending.resolve(
          new Response([204, 205, 304].includes(frame.status) ? null : body, {
            status: frame.status,
            headers: {
              ...frame.headers,
              "content-type": pending.contentType,
              "cache-control": "no-store",
              "x-content-type-options": "nosniff",
            },
          }),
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
          this.fail(tunnel, frame.id, pending, new Error("LIMIT_EXCEEDED"));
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
  async proxy(
    deviceId: string,
    runtimeEpoch: number,
    request: Request,
    path: string,
    headers: Record<string, string>,
  ) {
    const tunnel = this.tunnels.get(deviceId);
    if (!tunnel || tunnel.runtimeEpoch !== runtimeEpoch)
      return Response.json({ error: "DEVICE_OFFLINE" }, { status: 503 });
    if (tunnel.pending.size + tunnel.reading >= tunnelLimits.concurrentRequests)
      return Response.json({ error: "LIMIT_EXCEEDED" }, { status: 503 });
    // Read with an explicit byte budget even when Content-Length is absent or dishonest.
    const reader = request.body?.getReader();
    const signal = AbortSignal.any([
      request.signal,
      tunnel.abort.signal,
      AbortSignal.timeout(30_000),
    ]);
    const cancelBody = () => {
      void reader?.cancel().catch(() => {});
    };
    signal.addEventListener("abort", cancelBody, { once: true });
    tunnel.reading++;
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
            return Response.json({ error: "LIMIT_EXCEEDED" }, { status: 413 });
          }
          chunks.push(next.value);
        }
      }
      signal.throwIfAborted();
    } catch {
      return Response.json({ error: "DEVICE_OFFLINE" }, { status: 503 });
    } finally {
      tunnel.reading--;
      signal.removeEventListener("abort", cancelBody);
      reader?.releaseLock();
    }
    if (this.tunnels.get(deviceId) !== tunnel)
      return Response.json({ error: "DEVICE_OFFLINE" }, { status: 503 });
    const id = crypto.randomUUID();
    const frame = deviceTunnelFrame.parse({
      type: "request",
      id,
      path,
      method: request.method,
      headers,
      body: size ? Buffer.concat(chunks).toString("base64") : undefined,
    });
    try {
      return await new Promise<Response>((resolve, reject) => {
        const cancel = () => {
          this.send(tunnel, { type: "cancel", id });
          const pending = tunnel.pending.get(id);
          if (pending) this.fail(tunnel, id, pending, offline());
        };
        const timer = setTimeout(cancel, 30_000);
        timer.unref();
        const pending: Pending = {
          contentType:
            new URL(path, "http://device.invalid").pathname === "/v1/events"
              ? "text/event-stream"
              : "application/json",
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
  shutdown() {
    for (const tunnel of this.tunnels.values()) this.close(tunnel);
  }
}
