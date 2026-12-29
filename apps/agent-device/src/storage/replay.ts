import { atomicWrite } from "./files.ts";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

/** Caller holds the directory lock; serialize check-and-fsync before granting a session. */
export function persistentReplayStore(directory: string, now = Date.now) {
  let queue: Promise<unknown> = Promise.resolve();
  return {
    consume(jti: string, expiresAt: number): Promise<boolean> {
      const result = queue.then(async () => {
        const path = join(directory, "consumed-grants.json");
        let entries: Record<string, number> = {};
        try {
          entries = z
            .record(z.string(), z.number())
            .parse(JSON.parse(await readFile(path, "utf8")));
        } catch (error) {
          if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
        }
        const at = Math.floor(now() / 1000);
        if (entries[jti] !== undefined) return false;
        entries = Object.fromEntries(Object.entries(entries).filter(([, expiry]) => expiry > at));
        entries[jti] = expiresAt;
        await atomicWrite(path, JSON.stringify(entries));
        return true;
      });
      queue = result.catch(() => undefined);
      return result;
    },
  };
}
