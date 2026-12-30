import { presenceLeaseScript } from "./lease-script";
import type { RedisClient } from "bun";
import { Cache, Data, Duration, Effect, Exit, Schema } from "effect";

class ScriptLoadError extends Data.TaggedError("ScriptLoadError")<{ cause: unknown }> {}

const decodeSha = Schema.decodeUnknownEffect(
  Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/)),
);

type PresenceScriptCommand = (
  command: "SCRIPT" | "EVALSHA",
  args: string[],
) => ReturnType<RedisClient["send"]>;

export function createPresenceScriptRunner(send: PresenceScriptCommand) {
  const load = Effect.tryPromise({
    try: () => send("SCRIPT", ["LOAD", presenceLeaseScript]),
    catch: (cause) => new ScriptLoadError({ cause }),
  }).pipe(Effect.flatMap(decodeSha));
  const cache = Effect.runSync(
    Cache.makeWith((_generation: number) => load, {
      capacity: 1,
      timeToLive: (exit) => (Exit.isSuccess(exit) ? Duration.infinity : Duration.zero),
    }),
  );
  let generation = 0;
  return async (args: string[]) => {
    for (let attempt = 0; ; attempt++) {
      const current = generation;
      const sha = await Effect.runPromise(Cache.get(cache, current)).catch((error) => {
        throw error instanceof ScriptLoadError ? error.cause : error;
      });
      try {
        return await send("EVALSHA", [sha, ...args]);
      } catch (error) {
        if (!(error instanceof Error) || !/^NOSCRIPT(?: |$)/.test(error.message)) throw error;
        // Reloads have the same SHA. A late miss must only invalidate its own load.
        if (generation === current) generation++;
        if (attempt > 0) throw error;
      }
    }
  };
}
