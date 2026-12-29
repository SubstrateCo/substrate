import {
  deviceTunnelFrame,
  tunnelLimits,
  type DeviceTunnelFrame,
} from "@substrate/contracts/device-api";

/** Dispatch only into the existing API router, retaining its session and workspace checks. */
export function createTunnelDispatcher(options: {
  fetch(request: Request): Response | Promise<Response>;
  origin: string;
  send(frame: DeviceTunnelFrame): void;
}) {
  const active = new Map<string, AbortController>();
  const send = (frame: DeviceTunnelFrame) => options.send(deviceTunnelFrame.parse(frame));
  async function execute(
    frame: Extract<DeviceTunnelFrame, { type: "request" }>,
    abort: AbortController,
  ) {
    try {
      const body = frame.body === undefined ? undefined : Buffer.from(frame.body, "base64");
      if ((body?.byteLength ?? 0) > tunnelLimits.requestBytes)
        throw new Error("Request too large.");
      const response = await options.fetch(
        new Request(new URL(frame.path, options.origin).href, {
          method: frame.method,
          headers: frame.headers,
          body: body ? new Uint8Array(body) : undefined,
          signal: abort.signal,
        }),
      );
      if (abort.signal.aborted) {
        await response.body?.cancel();
        return;
      }
      const headers: Record<string, string> = {};
      for (const key of ["content-type", "cache-control"]) {
        const value = response.headers.get(key);
        if (value) headers[key] = value;
      }
      send({ type: "response-head", id: frame.id, status: response.status, headers });
      const reader = response.body?.getReader();
      const cancel = () => {
        void reader?.cancel().catch(() => {});
      };
      abort.signal.addEventListener("abort", cancel, { once: true });
      let bytes = 0;
      try {
        if (reader)
          for (;;) {
            const next = await reader.read();
            if (next.done) break;
            bytes += next.value.byteLength;
            if (bytes > tunnelLimits.streamBytes) throw new Error("Stream too large.");
            for (
              let offset = 0;
              offset < next.value.byteLength;
              offset += tunnelLimits.chunkBytes
            ) {
              abort.signal.throwIfAborted();
              send({
                type: "response-chunk",
                id: frame.id,
                body: Buffer.from(
                  next.value.subarray(offset, offset + tunnelLimits.chunkBytes),
                ).toString("base64"),
              });
            }
          }
      } finally {
        abort.signal.removeEventListener("abort", cancel);
        await reader?.cancel().catch(() => {});
        reader?.releaseLock();
      }
      abort.signal.throwIfAborted();
      send({ type: "response-end", id: frame.id });
    } catch {
      if (!abort.signal.aborted) send({ type: "error", id: frame.id, code: "REQUEST_FAILED" });
    } finally {
      active.delete(frame.id);
    }
  }
  return {
    receive(data: string) {
      if (Buffer.byteLength(data) > tunnelLimits.frameBytes) throw new Error("Frame too large.");
      const frame = deviceTunnelFrame.parse(JSON.parse(data));
      if (frame.type === "ping") {
        send({ type: "pong" });
        return;
      }
      if (frame.type === "pong") return;
      if (frame.type === "cancel") {
        active.get(frame.id)?.abort();
        return;
      }
      if (frame.type !== "request") throw new Error("Unexpected tunnel frame.");
      if (active.has(frame.id)) throw new Error("Duplicate request.");
      if (active.size >= tunnelLimits.concurrentRequests) {
        send({ type: "error", id: frame.id, code: "LIMIT_EXCEEDED" });
        return;
      }
      const abort = new AbortController();
      active.set(frame.id, abort);
      void execute(frame, abort).catch(() => abort.abort());
    },
    close() {
      for (const abort of active.values()) abort.abort();
      active.clear();
    },
  };
}
