import type { PresenceActivity, PresenceState } from "@substrate/contracts/presence";
import type { PresencePerson, StoredPresencePreferences } from "@substrate/database/trusted";

import { environment } from "../../../environment";
import { createPresenceScriptRunner } from "./script-runner";
import { RedisClient } from "bun";
import { z } from "zod";

export const presencePublication = z.union([
  z
    .object({
      type: z.literal("state"),
      userId: z.string(),
      state: z.enum(["active", "away", "offline"]),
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
    operation: "open" | "renew" | "close" | "read",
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
      .tuple([z.enum(["active", "away", "offline"]), z.boolean()])
      .parse(JSON.parse(String(result)));
    if (!accepted && (operation === "open" || operation === "renew"))
      throw new Error("Presence connection lease expired");
    return state;
  }
  return {
    mutate,
    async sweep() {
      if (!client.connected) await client.connect();
      // Bounded work on each node. EVAL rechecks the deadline, so concurrent sweepers are safe.
      const time = await client.send("TIME", []);
      const parts = z.tuple([z.string(), z.string()]).parse(time);
      const now = Number(parts[0]) * 1000 + Math.floor(Number(parts[1]) / 1000);
      for (let batch = 0; batch < 4; batch++) {
        const people = z
          .array(z.string())
          .parse(
            await client.send("ZRANGEBYSCORE", [due, "-inf", String(now), "LIMIT", "0", "128"]),
          );
        await Promise.all(people.map((userId) => mutate({ userId }, "read")));
        if (people.length < 128) break;
      }
    },
    close() {
      client.close();
    },
    topic,
  };
}
export type PresenceStore = ReturnType<typeof createPresenceStore>;
