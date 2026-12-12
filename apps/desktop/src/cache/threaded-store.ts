import type { WorkspaceCache } from "@substrate/client-storage/workspace-cache";

import type { CacheMethod, CacheReply, CacheRequest, CacheValue } from "./protocol.ts";
import type { EventEmitter } from "node:events";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";

const requestTimeoutMs = 30_000;

export async function openThreadedWorkspaceCache(path: string): Promise<WorkspaceCache> {
  const development = import.meta.url.endsWith(".ts");
  const entry = development
    ? new URL("./workspace-cache-worker.ts", import.meta.url)
    : new URL("./workspace-cache-worker.mjs", import.meta.url);
  // Node workers need a real file path outside Electron's ASAR virtual filesystem.
  const physical = fileURLToPath(entry).replace(/([\\/])app\.asar([\\/])/, "$1app.asar.unpacked$2");
  // SAFETY: Node Worker inherits EventEmitter; Bun's checker misses this in Node 26's types.
  const worker = new Worker(pathToFileURL(physical), {
    workerData: { path },
    execArgv: development ? ["--experimental-strip-types"] : [],
  }) as Worker & Pick<EventEmitter, "on">;
  const pending = new Map<
    number,
    {
      resolve(value: CacheValue): void;
      reject(error: Error): void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  let nextId = 0;
  let failure: Error | undefined;
  let closing: Promise<void> | undefined;

  function fail(error: Error) {
    if (failure) return;
    failure = error;
    for (const call of pending.values()) {
      clearTimeout(call.timer);
      call.reject(error);
    }
    pending.clear();
    void worker.terminate();
  }
  function wait(id: number): Promise<CacheValue> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => fail(new Error("Workspace cache worker timed out")),
        requestTimeoutMs,
      );
      pending.set(id, { resolve, reject, timer });
    });
  }
  worker.on("error", fail);
  worker.on("messageerror", fail);
  worker.on("exit", (code: number) => fail(new Error(`Workspace cache worker exited (${code})`)));
  worker.on("message", (reply: CacheReply) => {
    const call = pending.get(reply.id);
    if (!call) return;
    pending.delete(reply.id);
    clearTimeout(call.timer);
    if (reply.ok) call.resolve(reply.value);
    else call.reject(new Error(reply.error));
  });

  try {
    await wait(0);
  } catch (error) {
    fail(error instanceof Error ? error : new Error(String(error)));
    throw error;
  }

  function call<M extends CacheMethod>(
    method: M,
    args: Parameters<WorkspaceCache[M]>,
  ): Promise<Awaited<ReturnType<WorkspaceCache[M]>>> {
    if (failure) return Promise.reject(failure);
    const id = ++nextId;
    const result = wait(id);
    try {
      // SAFETY: args uses the selected WorkspaceCache method's parameter tuple.
      worker.postMessage({ id, method, args } as CacheRequest);
    } catch (error) {
      fail(error instanceof Error ? error : new Error(String(error)));
    }
    // SAFETY: the worker dispatches this method and replies with its result under the same id.
    return result as Promise<Awaited<ReturnType<WorkspaceCache[M]>>>;
  }
  function run<M extends CacheMethod>(method: M, args: Parameters<WorkspaceCache[M]>) {
    if (closing) return Promise.reject(new Error("Workspace cache is closed"));
    return call(method, args);
  }
  return {
    get: (...args) => run("get", args),
    put: (...args) => run("put", args),
    remove: (...args) => run("remove", args),
    clear: (...args) => run("clear", args),
    stats: (...args) => run("stats", args),
    close() {
      closing ??= call("close", []).finally(async () => {
        await worker.terminate();
      });
      return closing;
    },
  };
}
