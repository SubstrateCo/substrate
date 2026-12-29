import type { HostQuotaInput } from "@substrate/contracts/agent-work/control";
import {
  quotaSnapshotSchema,
  type AgentQuotaView,
  type HarnessKind,
} from "@substrate/contracts/harness-runtime";
import { utcTimestamp } from "@substrate/contracts/timestamps";

import { environment } from "../../environment";
import { RedisClient } from "bun";
import { z } from "zod";

export interface QuotaScope {
  userId: string;
  organizationId: string;
  userAgentId: string;
  deviceId: string;
  harness: HarnessKind;
}
const storedQuota = quotaSnapshotSchema.extend({
  connectionId: z.uuid(),
  receivedAt: z.iso.datetime({ offset: true }),
});
const quotaValues = z.array(
  z
    .string()
    .nullable()
    .transform((value): AgentQuotaView | null => {
      if (!value) return null;
      try {
        const { pools, receivedAt } = storedQuota.parse(JSON.parse(value));
        return { pools, receivedAt };
      } catch {
        return null;
      }
    }),
);

function observationTime(value: string) {
  const at = utcTimestamp.parse(value);
  const fraction = at.slice(20, -1).replace(/0+$/, "").padEnd(3, "0");
  return `${at.slice(0, 20)}${fraction}Z`;
}

// Expiry is renewed by the home host's backstop cycle, without inventing a new observation time.
const write = `
local old = redis.call('GET', KEYS[1])
if ARGV[1] == '' then
  if old and cjson.decode(old).connectionId == ARGV[2] then
    redis.call('DEL', KEYS[1])
    return 1
  end
  return 0
end
-- Reports use UTC with normalized fractional precision. Remove Z so a shorter
-- fractional prefix sorts before a later submillisecond observation.
if old and string.sub(cjson.decode(old).receivedAt, 1, -2) > string.sub(cjson.decode(ARGV[1]).receivedAt, 1, -2) then return 0 end
redis.call('SET', KEYS[1], ARGV[1], 'EX', 900)
if old == ARGV[1] then return 0 end
return 1
`;

export function createQuotaStore(options: { url?: string; prefix?: string } = {}) {
  let client: RedisClient | undefined;
  const prefix = options.prefix ?? `${environment.realtimeChannel}:agent-quota`;
  const key = (scope: QuotaScope) =>
    `${prefix}:${scope.organizationId}:${scope.userId}:${scope.userAgentId}:${scope.deviceId}:${scope.harness}`;
  const ready = async () => {
    client ??= new RedisClient(options.url ?? environment.valkeyURL, {
      enableOfflineQueue: false,
      autoReconnect: true,
      connectionTimeout: 1_000,
    });
    if (!client.connected) await client.connect();
    return client;
  };
  return {
    async read(scopes: QuotaScope[]): Promise<(AgentQuotaView | null)[]> {
      if (!scopes.length) return [];
      try {
        const connection = await ready();
        const values = await connection.send("MGET", scopes.map(key));
        return quotaValues.parse(values);
      } catch {
        // Usage is unknown during a cache outage; agent work is not failed.
        return scopes.map(() => null);
      }
    },
    async report(
      scope: QuotaScope,
      input: Pick<HostQuotaInput, "connectionId" | "snapshot" | "receivedAt">,
    ) {
      const connection = await ready();
      const value =
        input.snapshot === null
          ? ""
          : JSON.stringify({
              ...input.snapshot,
              connectionId: input.connectionId,
              receivedAt: observationTime(input.receivedAt),
            });
      return (
        Number(
          await connection.send("EVAL", [write, "1", key(scope), value, input.connectionId]),
        ) === 1
      );
    },
    close: () => client?.close(),
  };
}
export type QuotaStore = Pick<ReturnType<typeof createQuotaStore>, "read" | "report">;
