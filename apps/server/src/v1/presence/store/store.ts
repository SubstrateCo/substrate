import {
  presenceState,
  type PresenceActivity,
  type PresenceState,
} from "@substrate/contracts/presence";
import type { PresencePerson, StoredPresencePreferences } from "@substrate/database/trusted";

import { environment } from "../../../environment";
import { createPresenceScriptRunner } from "./script-runner";
import { RedisClient } from "bun";
import { Data, Effect } from "effect";
import { z } from "zod";

const sweepBatchSize = 128;

class PresenceSweepError extends Data.TaggedError("PresenceSweepError")<{
  readonly cause: unknown;
}> {}

export const presencePublication = z.union([
  z
    .object({
      type: z.literal("state"),
      userId: z.string(),
      state: presenceState,
    })
    .strict(),
  z
    .object({
      type: z.literal("preferences"),
      userId: z.string(),
      organizationId: z.string().nullable(),
    })
    .strict(),
]);
export type PresencePublication = z.infer<typeof presencePublication>;

export function createPresenceStore(options: { url?: string; topic?: string } = {}) {
  const topic = options.topic ?? `${environment.realtimeChannel}:presence`;
  const prefix = `${topic}:`;
  const due = `${prefix}due`;
  const client = new RedisClient(options.url ?? environment.valkeyURL, {
    enableOfflineQueue: false,
    autoReconnect: true,
    connectionTimeout: 1_000,
  });
  const runScript = createPresenceScriptRunner((command, args) => client.send(command, args));
  async function mutate(
    person: Pick<PresencePerson, "userId">,
    operation: "open" | "renew" | "close" | "disconnect" | "read",
    connection = "",
    sequence = 0,
    activity: PresenceActivity = "away",
    stored?: StoredPresencePreferences,
  ): Promise<PresenceState> {
    if (!client.connected) await client.connect();
    const preference = stored
      ? JSON.stringify({
          mode: stored.preferences.mode,
          revision: stored.revision,
          checkedAt: stored.checkedAt,
          expiresAt: stored.preferences.expiresAt ? Date.parse(stored.preferences.expiresAt) : 0,
        })
      : "";
    const result = await runScript([
      "3",
      `${prefix}person:${person.userId}`,
      due,
      `${prefix}connection:${connection}`,
      operation,
      person.userId,
      connection,
      String(sequence),
      activity,
      preference,
      topic,
    ]);
    const [state, accepted] = z
      .tuple([presenceState, z.boolean()])
      .parse(JSON.parse(String(result)));
    if (!accepted && (operation === "open" || operation === "renew"))
      throw new Error("Presence connection lease expired");
    return state;
  }
  return {
    mutate,
    /** Private delivery hint only. Presence outages must not block a push. */
    async desktopActive(userId: string) {
      if (!client.connected) return false;
      const until = await client
        .hget(`${prefix}person:${userId}`, "desktopUntil")
        .catch(() => null);
      return Number(until) > Date.now();
    },
    /**
     * Recomputes the people whose lease, preference freshness or away status ran out. Returns when
     * the next one is due on this server's clock, or undefined when nobody is due.
     */
    async sweep(): Promise<number | undefined> {
      if (!client.connected) await client.connect();
      // Bounded work on each node. EVAL rechecks the deadline, so concurrent sweepers are safe.
      const localNow = Date.now();
      const time = await client.send("TIME", []);
      const parts = z.tuple([z.string(), z.string()]).parse(time);
      const now = Number(parts[0]) * 1000 + Math.floor(Number(parts[1]) / 1000);
      for (let batch = 0; batch < 4; batch++) {
        const args = [due, "-inf", String(now), "LIMIT", "0", String(sweepBatchSize)];
        const people = z.array(z.string()).parse(await client.send("ZRANGEBYSCORE", args));
        if (people.length === 0) break;
        await Effect.runPromise(
          Effect.forEach(
            people,
            (userId) =>
              Effect.tryPromise({
                try: () => mutate({ userId }, "read"),
                catch: (cause) => new PresenceSweepError({ cause }),
              }),
            { concurrency: sweepBatchSize, discard: true },
          ),
        );
        if (people.length < sweepBatchSize) break;
        if (batch === 3) return Date.now();
      }
      const earliest = z
        .array(z.tuple([z.string(), z.coerce.number()]))
        .parse(await client.send("ZRANGE", [due, "0", "0", "WITHSCORES"]))
        .at(0);
      return earliest && localNow + (earliest[1] - now);
    },
    close() {
      client.close();
    },
    topic,
  };
}
export type PresenceStore = ReturnType<typeof createPresenceStore>;
