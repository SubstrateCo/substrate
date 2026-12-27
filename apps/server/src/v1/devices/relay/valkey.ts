import {
  deviceTunnelFrame,
  tunnelLimits,
  type DeviceTunnelFrame,
} from "@substrate/contracts/device-api";

import { environment } from "../../../environment";
import { BackgroundWorkError } from "../../../shared/background-work-error";
import { createRedisSubscription } from "../../../shared/redis-subscription";
import { RedisClient } from "bun";
import { Effect } from "effect";
import { z } from "zod";

export const relayOwnerTtlMs = 50_000;

export interface RelayOwner {
  instanceId: string;
  runtimeEpoch: number;
  tunnelId: string;
}

export type RelayResponseFrame = Extract<
  DeviceTunnelFrame,
  { type: "response-head" | "response-chunk" | "response-end" | "error" }
>;

const requestFrame = deviceTunnelFrame.refine(
  (frame): frame is Extract<DeviceTunnelFrame, { type: "request" }> => frame.type === "request",
);
const responseFrame = deviceTunnelFrame.refine(
  (frame): frame is RelayResponseFrame =>
    frame.type === "response-head" ||
    frame.type === "response-chunk" ||
    frame.type === "response-end" ||
    frame.type === "error",
);

export const relayClusterMessage = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("proxy-request"),
    replyTo: z.string().min(1).max(128),
    deviceId: z.uuid(),
    runtimeEpoch: z.number().int().min(1),
    frame: requestFrame,
  }),
  z.strictObject({
    type: z.literal("proxy-cancel"),
    deviceId: z.uuid(),
    id: z.uuid(),
  }),
  z.strictObject({
    type: z.literal("proxy-response"),
    deviceId: z.uuid(),
    frame: responseFrame,
  }),
  z.strictObject({
    type: z.literal("invalidate"),
    originInstanceId: z.string().min(1).max(128),
    deviceId: z.uuid(),
  }),
  z.strictObject({
    type: z.literal("supersede"),
    originInstanceId: z.string().min(1).max(128),
    deviceId: z.uuid(),
    tunnelId: z.string().min(1).max(128),
  }),
]);
export type RelayClusterMessage = z.infer<typeof relayClusterMessage>;

export interface RelayClusterHandlers {
  onMessage(message: RelayClusterMessage): void;
  onAvailabilityChange(available: boolean): void;
}

export interface RelayCluster {
  readonly instanceId: string;
  available(): boolean;
  start(handlers: RelayClusterHandlers): Promise<void>;
  stop(): Promise<void>;
  claim(deviceId: string, runtimeEpoch: number, tunnelId: string): Promise<void>;
  renew(deviceId: string, runtimeEpoch: number, tunnelId: string): Promise<boolean>;
  release(deviceId: string, runtimeEpoch: number, tunnelId: string): Promise<void>;
  clearOwner(deviceId: string): Promise<void>;
  getOwner(deviceId: string): Promise<RelayOwner | null>;
  getOwners(deviceIds: string[]): Promise<Map<string, RelayOwner>>;
  publishToInstance(
    instanceId: string,
    message: Extract<
      RelayClusterMessage,
      { type: "proxy-request" | "proxy-cancel" | "proxy-response" }
    >,
  ): Promise<void>;
  publishControl(
    message: Extract<RelayClusterMessage, { type: "invalidate" | "supersede" }>,
  ): Promise<void>;
}

const renewOwnerScript = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('PEXPIRE', KEYS[1], ARGV[2])
end
return 0
`;

const releaseOwnerScript = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;

export function encodeRelayOwner(owner: RelayOwner): string {
  return `${owner.instanceId}|${owner.runtimeEpoch}|${owner.tunnelId}`;
}

export function decodeRelayOwner(raw: string | null | undefined): RelayOwner | null {
  if (!raw) return null;
  const parts = raw.split("|");
  if (parts.length !== 3) return null;
  const [instanceId, epochRaw, tunnelId] = parts;
  if (!instanceId || !tunnelId) return null;
  const runtimeEpoch = Number(epochRaw);
  if (!Number.isInteger(runtimeEpoch) || runtimeEpoch < 1) return null;
  return { instanceId, runtimeEpoch, tunnelId };
}

/**
 * Valkey-backed cross-replica relay transport.
 * Each API replica subscribes to one shared control channel and one per-instance inbox channel,
 * while local tunnels register short-TTL owner keys refreshed on the tunnel heartbeat.
 */
export function createValkeyRelayCluster(
  options: {
    url?: string;
    prefix?: string;
    instanceId?: string;
    ownerTtlMs?: number;
  } = {},
): RelayCluster {
  const url = options.url ?? environment.valkeyURL;
  const prefix = options.prefix ?? `${environment.realtimeChannel}:device-relay:v1`;
  const instanceId = options.instanceId ?? crypto.randomUUID();
  const ownerTtlMs = options.ownerTtlMs ?? relayOwnerTtlMs;
  const controlChannel = `${prefix}:control`;
  const instanceChannel = (id: string) => `${prefix}:inst:${id}`;
  const ownerKey = (deviceId: string) => `${prefix}:owner:${deviceId}`;

  const commandClient = new RedisClient(url, {
    autoReconnect: true,
    enableOfflineQueue: false,
    connectionTimeout: 1_000,
  });
  let connecting: Promise<void> | undefined;
  let subscription: ReturnType<typeof createRedisSubscription> | undefined;
  let isAvailable = false;
  let stopped = false;

  async function ensureCommandClient() {
    if (stopped) throw new Error("Device relay cluster stopped");
    if (commandClient.connected) return commandClient;
    if (!connecting) {
      connecting = commandClient.connect().finally(() => {
        connecting = undefined;
      });
    }
    await connecting;
    return commandClient;
  }

  function parseMessage(raw: string): RelayClusterMessage | null {
    if (Buffer.byteLength(raw) > tunnelLimits.frameBytes + 2048) return null;
    try {
      const parsed = relayClusterMessage.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  return {
    instanceId,
    available() {
      return isAvailable && !stopped;
    },
    async start(handlers) {
      if (stopped || subscription) return;
      subscription = createRedisSubscription(
        url,
        "DeviceRelay",
        (available) => {
          isAvailable = available;
          handlers.onAvailabilityChange(available);
        },
        ({ client, ready, down }) =>
          Effect.gen(function* () {
            const dispatch = (raw: string) => {
              const message = parseMessage(raw);
              if (message) handlers.onMessage(message);
            };
            yield* Effect.tryPromise({
              try: () => client.subscribe(controlChannel, dispatch),
              catch: (cause) => new BackgroundWorkError({ cause }),
            });
            yield* Effect.tryPromise({
              try: () => client.subscribe(instanceChannel(instanceId), dispatch),
              catch: (cause) => new BackgroundWorkError({ cause }),
            });
            yield* Effect.tryPromise({
              try: () => ensureCommandClient(),
              catch: (cause) => new BackgroundWorkError({ cause }),
            });
            ready();
            return yield* down;
          }),
      );
      await subscription.start();
    },
    async stop() {
      if (stopped) return;
      stopped = true;
      isAvailable = false;
      const active = subscription;
      subscription = undefined;
      if (active) await active.stop();
      commandClient.close();
    },
    async claim(deviceId, runtimeEpoch, tunnelId) {
      const client = await ensureCommandClient();
      const value = encodeRelayOwner({ instanceId, runtimeEpoch, tunnelId });
      await client.send("SET", [ownerKey(deviceId), value, "PX", String(ownerTtlMs)]);
      await client.publish(
        controlChannel,
        JSON.stringify({
          type: "supersede",
          originInstanceId: instanceId,
          deviceId,
          tunnelId,
        }),
      );
    },
    async renew(deviceId, runtimeEpoch, tunnelId) {
      const client = await ensureCommandClient();
      const value = encodeRelayOwner({ instanceId, runtimeEpoch, tunnelId });
      const result = await client.send("EVAL", [
        renewOwnerScript,
        "1",
        ownerKey(deviceId),
        value,
        String(ownerTtlMs),
      ]);
      return Number(result) === 1;
    },
    async release(deviceId, runtimeEpoch, tunnelId) {
      const client = await ensureCommandClient();
      const value = encodeRelayOwner({ instanceId, runtimeEpoch, tunnelId });
      await client.send("EVAL", [releaseOwnerScript, "1", ownerKey(deviceId), value]);
    },
    async clearOwner(deviceId) {
      const client = await ensureCommandClient();
      await client.send("DEL", [ownerKey(deviceId)]);
    },
    async getOwner(deviceId) {
      const client = await ensureCommandClient();
      const raw = await client.get(ownerKey(deviceId));
      return decodeRelayOwner(raw);
    },
    async getOwners(deviceIds) {
      const owners = new Map<string, RelayOwner>();
      if (deviceIds.length === 0) return owners;
      const client = await ensureCommandClient();
      const raw = await client.send("MGET", deviceIds.map(ownerKey));
      const parsed = z.array(z.string().nullable()).safeParse(raw);
      if (!parsed.success) return owners;
      for (let i = 0; i < deviceIds.length; i++) {
        const decoded = decodeRelayOwner(parsed.data[i]);
        if (decoded) owners.set(deviceIds[i]!, decoded);
      }
      return owners;
    },
    async publishToInstance(targetInstanceId, message) {
      const client = await ensureCommandClient();
      await client.publish(instanceChannel(targetInstanceId), JSON.stringify(message));
    },
    async publishControl(message) {
      const client = await ensureCommandClient();
      await client.publish(controlChannel, JSON.stringify(message));
    },
  };
}
