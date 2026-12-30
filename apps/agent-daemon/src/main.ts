import { rpc } from "@substrate/agent-daemon-client/rpc";
import { daemonMethod, daemonProtocol, initialize } from "@substrate/contracts/agent-daemon";

import { createDaemon } from "./service.ts";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

// stdout is reserved for framed RPC, including when a dependency logs a diagnostic.
console.log = console.info = console.error;
let service: ReturnType<typeof createDaemon> | undefined;
let lock: DatabaseSync | undefined;
let closing: Promise<void> | undefined;
function shutdown() {
  return (closing ??= service?.shutdown() ?? Promise.resolve());
}
function exit() {
  setTimeout(() => process.exit(1), 5_000).unref();
  void shutdown().then(
    () => process.exit(0),
    () => process.exit(1),
  );
}
const peer: ReturnType<typeof rpc> = rpc(
  process.stdin,
  process.stdout,
  (method, params) => {
    if (method === "initialize" && !service && !closing) {
      const config = initialize.parse(params);
      mkdirSync(config.accountsDirectory, { recursive: true, mode: 0o700 });
      // A dedicated SQLite file gives us an OS-backed lock released even on a hard crash.
      // Never take an exclusive lock on a user's agent database.
      lock = new DatabaseSync(join(config.accountsDirectory, "agent-daemon.lock"));
      try {
        lock.exec("BEGIN EXCLUSIVE");
        service = createDaemon(config, peer);
      } catch (error) {
        lock.close();
        throw error;
      }
      return daemonProtocol;
    }
    if (!service) throw new Error("Daemon not initialized.");
    if (method === "shutdown") return shutdown();
    return service.handle(daemonMethod.parse(method), params);
  },
  exit,
);
process.once("SIGTERM", exit);
process.once("SIGINT", exit);
