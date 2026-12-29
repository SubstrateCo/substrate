import { presenceLeaseScript } from "./lease-script";
import type { RedisClient } from "bun";
import { z } from "zod";

type PresenceScriptCommand = (
  command: "SCRIPT" | "EVALSHA",
  args: string[],
) => ReturnType<RedisClient["send"]>;

export function createPresenceScriptRunner(send: PresenceScriptCommand) {
  let cached: Promise<string> | undefined;
  function load() {
    cached ??= send("SCRIPT", ["LOAD", presenceLeaseScript])
      .then((value) =>
        z
          .string()
          .regex(/^[0-9a-f]{40}$/)
          .parse(value),
      )
      .catch((error: unknown) => {
        cached = undefined;
        throw error;
      });
    return cached;
  }
  return async (args: string[]) => {
    const current = load();
    const sha = await current;
    try {
      return await send("EVALSHA", [sha, ...args]);
    } catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith("NOSCRIPT")) throw error;
      // Reloads have the same SHA. A late miss must only invalidate its own load.
      if (cached === current) cached = undefined;
      return send("EVALSHA", [await load(), ...args]);
    }
  };
}
