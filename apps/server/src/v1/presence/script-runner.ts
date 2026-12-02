import { presenceLeaseScript } from "./lease-script";
import type { RedisClient } from "bun";
import { z } from "zod";

type PresenceScriptCommand = (
  command: "SCRIPT" | "EVALSHA",
  args: string[],
) => ReturnType<RedisClient["send"]>;

export function createPresenceScriptRunner(send: PresenceScriptCommand) {
  let sha: string | undefined;
  let loading: Promise<string> | undefined;
  async function load() {
    if (sha) return sha;
    loading ??= send("SCRIPT", ["LOAD", presenceLeaseScript]).then((value) =>
      z
        .string()
        .regex(/^[0-9a-f]{40}$/)
        .parse(value),
    );
    try {
      sha = await loading;
      return sha;
    } finally {
      loading = undefined;
    }
  }
  return async (args: string[]) => {
    const current = await load();
    try {
      return await send("EVALSHA", [current, ...args]);
    } catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith("NOSCRIPT")) throw error;
      sha = undefined;
      return send("EVALSHA", [await load(), ...args]);
    }
  };
}
