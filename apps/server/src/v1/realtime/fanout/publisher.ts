import type { RealtimeHint } from "@substrate/contracts/realtime";
import type { OutboxBatch, RealtimeChange } from "@substrate/database/trusted";

import { environment } from "../../../environment";
import { RedisClient } from "bun";

export interface OutboxStore {
  record: (hints: RealtimeHint[]) => Promise<void>;
  finish: (id: string) => Promise<void>;
  /** Asks the relay to deliver a batch that failed to publish once it is due. */
  retry: () => void;
}

/**
 * Deletes published outbox rows together: the rows that finish within `delayMs` leave in one
 * statement. `finish` only queues, so publishing never waits for the delete. The relay claims a
 * row no sooner than 10 seconds after its commit, so keep `delayMs` far below that. A row whose
 * delete fails, or is still queued when the process stops, stays for the relay.
 */
export function batchOutboxFinish(finish: (ids: string[]) => Promise<void>, delayMs = 50) {
  let pending: string[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const running = new Set<Promise<void>>();
  function flush() {
    clearTimeout(timer);
    timer = undefined;
    const ids = pending;
    pending = [];
    if (ids.length) {
      const deleting = finish(ids)
        .catch(() => {})
        .finally(() => running.delete(deleting));
      running.add(deleting);
    }
    return Promise.all(running).then(() => {});
  }
  return {
    finish(this: void, id: string) {
      pending.push(id);
      if (!timer) {
        timer = setTimeout(() => void flush(), delayMs);
        timer.unref();
      }
      return Promise.resolve();
    },
    flush,
  };
}

export function createRefreshPublisher(
  send: (message: string) => Promise<void>,
  reportFailure: () => void,
  outbox: OutboxStore,
) {
  return async (hints: RealtimeHint[] | Promise<RealtimeHint[]>, stored?: OutboxBatch) => {
    let changes: RealtimeChange[];
    try {
      changes =
        stored?.changes ?? (await hints).map((hint) => ({ ...hint, id: crypto.randomUUID() }));
    } catch {
      reportFailure();
      return;
    }
    if (!changes.length) return;
    try {
      await send(JSON.stringify(changes));
    } catch {
      reportFailure();
      if (!stored) await outbox.record(changes).catch(() => {});
      outbox.retry();
      return;
    }
    if (stored) await outbox.finish(stored.id).catch(() => {});
  };
}

export function createRedisTransport() {
  let client: RedisClient | undefined;
  let closed = false;
  async function send(message: string) {
    if (closed) throw new Error("The realtime publisher is closed.");
    client ??= new RedisClient(environment.valkeyURL, {
      enableOfflineQueue: false,
      autoReconnect: false,
      connectionTimeout: 1_000,
    });
    if (!client.connected) await client.connect();
    await client.publish(environment.realtimeChannel, message);
  }
  function close() {
    closed = true;
    client?.close();
    client = undefined;
  }
  return { send, close };
}

export function createRedisPublisher(outbox: OutboxStore) {
  const transport = createRedisTransport();
  const publish = createRefreshPublisher(
    transport.send,
    () => console.warn("Realtime publish failed; the outbox relay will retry"),
    outbox,
  );
  return { ...transport, publish };
}
