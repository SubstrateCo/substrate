import { openWorkspaceCache } from "@substrate/client-storage/workspace-cache";

import type { CacheReply, CacheRequest, CacheValue } from "./protocol.ts";
import { parentPort, workerData } from "node:worker_threads";

if (!parentPort) throw new Error("Workspace cache requires a worker thread");
const port = parentPort;
function reply(message: CacheReply) {
  port.postMessage(message);
}

try {
  const cache = await openWorkspaceCache(workerData.path);
  port.on("message", async (request: CacheRequest) => {
    const { id } = request;
    try {
      let value: CacheValue;
      switch (request.method) {
        case "get":
          value = await cache.get(...request.args);
          break;
        case "put":
          value = await cache.put(...request.args);
          break;
        case "remove":
          value = await cache.remove(...request.args);
          break;
        case "clear":
          value = await cache.clear(...request.args);
          break;
        case "stats":
          value = await cache.stats(...request.args);
          break;
        case "close":
          value = await cache.close();
          break;
      }
      reply({ id, ok: true, value });
    } catch (error) {
      reply({ id, ok: false, error: error instanceof Error ? error.message : String(error) });
    } finally {
      if (request.method === "close") port.close();
    }
  });
  reply({ id: 0, ok: true, value: undefined });
} catch (error) {
  reply({ id: 0, ok: false, error: error instanceof Error ? error.message : String(error) });
  port.close();
}
