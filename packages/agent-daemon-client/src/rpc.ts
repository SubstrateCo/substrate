import type { Readable, Writable } from "node:stream";
import { z } from "zod";

const id = z.number().int().positive();
const message = z.union([
  z.strictObject({
    jsonrpc: z.literal("2.0"),
    method: z.string(),
    params: z.json().optional(),
    id: id.optional(),
  }),
  z.strictObject({ jsonrpc: z.literal("2.0"), id, result: z.json() }),
  z.strictObject({
    jsonrpc: z.literal("2.0"),
    id,
    error: z.object({ code: z.number(), message: z.string(), data: z.string().optional() }),
  }),
]);
const maxFrame = 32 * 1024 * 1024;

/** One private, full-duplex JSON-RPC connection. Never resend an unacknowledged mutation. */
export function rpc<Result>(
  input: Readable,
  output: Writable,
  handle: (method: string, params: z.core.util.JSONType | undefined, signal: AbortSignal) => Result,
  disconnected: () => void,
) {
  let next = 0;
  let closed = false;
  let buffer = "";
  const pending = new Map<number, ReturnType<typeof Promise.withResolvers<z.core.util.JSONType>>>();
  const running = new Map<number, AbortController>();
  function close() {
    if (closed) return;
    closed = true;
    for (const request of pending.values()) request.reject(new Error("Agent daemon disconnected."));
    pending.clear();
    for (const task of running.values()) task.abort();
    running.clear();
    disconnected();
  }
  function send<Payload>(
    frame:
      | { method: string; id?: number; params?: Payload }
      | { id: number; result: Payload }
      | { id: number; error: { code: number; message: string; data?: string } },
  ) {
    if (closed) throw new Error("Agent daemon disconnected.");
    const data = JSON.stringify({ jsonrpc: "2.0", ...frame }) + "\n";
    if (data.length > maxFrame || output.writableLength > maxFrame) {
      close();
      throw new Error("Agent daemon channel overloaded.");
    }
    output.write(data);
  }
  async function receive(frame: z.output<typeof message>) {
    const { id } = frame;
    if (!("method" in frame)) {
      const request = pending.get(frame.id);
      if ("error" in frame)
        request?.reject(Object.assign(new Error(frame.error.message), { code: frame.error.data }));
      else request?.resolve(frame.result);
      return;
    }
    if (frame.method === "$/cancelRequest") {
      running.get(z.object({ id: z.number() }).parse(frame.params).id)?.abort();
      return;
    }
    const controller = new AbortController();
    if (id) running.set(id, controller);
    try {
      const result = await handle(frame.method, frame.params, controller.signal);
      if (id && !closed) send({ id, result: result ?? null });
    } catch (error) {
      if (!id || closed) return;
      const code = z.object({ code: z.string() }).safeParse(error).data?.code;
      const message =
        error instanceof Error &&
        ["McpConnectionError", "HarnessCommandError", "VaultUnavailable"].includes(error.name)
          ? error.message
          : "Agent operation failed.";
      send({ id, error: { code: -32000, message, data: code } });
    } finally {
      if (id) running.delete(id);
    }
  }
  input.setEncoding("utf8");
  input.on("data", (chunk: string) => {
    if (closed) return;
    buffer += chunk;
    try {
      let end: number;
      while ((end = buffer.indexOf("\n")) >= 0) {
        if (end > maxFrame) return close();
        const frame = message.parse(JSON.parse(buffer.slice(0, end)));
        buffer = buffer.slice(end + 1);
        void receive(frame).catch(close);
      }
      if (buffer.length > maxFrame) close();
    } catch {
      close();
    }
  });
  input.once("end", close).once("error", close).once("close", close);
  output.once("error", close).once("close", close);
  return {
    close,
    notify<Params>(method: string, params?: Params) {
      if (!closed) send({ method, params });
    },
    async call<Params>(method: string, params?: Params, signal?: AbortSignal, timeout = 330_000) {
      if (closed) throw new Error("Agent daemon disconnected.");
      const id = ++next;
      const deadline = AbortSignal.timeout(timeout);
      const lifetime = signal ? AbortSignal.any([signal, deadline]) : deadline;
      lifetime.throwIfAborted();
      const request = Promise.withResolvers<z.core.util.JSONType>();
      const cancel = () => {
        request.reject(lifetime.reason);
        if (!closed) {
          try {
            send({ method: "$/cancelRequest", params: { id } });
          } catch {
            close();
          }
        }
      };
      pending.set(id, request);
      lifetime.addEventListener("abort", cancel, { once: true });
      try {
        try {
          send({ id, method, params });
        } catch (error) {
          request.reject(error);
        }
        return await request.promise;
      } finally {
        pending.delete(id);
        lifetime.removeEventListener("abort", cancel);
      }
    },
  };
}
