import type { PresenceClientMessage } from "@substrate/contracts/presence";
import { realtimeKeys } from "@substrate/contracts/realtime";
import type {
  RealtimeAudience,
  RealtimeDomain,
  RealtimeEvent,
  RealtimeReplay,
  RealtimeScope,
  RecordDetail,
} from "@substrate/contracts/realtime";
import type { AudienceFilter, RealtimeReceiver } from "@substrate/database/realtime";

import type { PresenceRealtime } from "../presence/realtime";

export interface Change extends Partial<RecordDetail> {
  id: string;
  audience: Readonly<RealtimeAudience>;
  domain: RealtimeDomain;
  scope?: RealtimeScope;
  messageId?: string;
  threadId?: string | null;
  projectId?: string;
  taskIds?: string[];
}

export interface Transport {
  send(data: string): number;
  close(code: number, reason: string): void;
  terminate(): void;
  ping(): void;
  bufferedAmount(): number;
}

export interface HubDependencies {
  authenticate(headers: Headers, organizationId: string | null): Promise<RealtimeReceiver | null>;
  recipients(audience: Readonly<RealtimeAudience>): Promise<AudienceFilter>;
  reportFailure(): void;
  presence?: PresenceRealtime;
}

interface Connection {
  id: string;
  presence: boolean;
  identity: RealtimeReceiver;
  headers: Headers;
  transport?: Transport;
  expiresAt: number;
  awaitingPong: boolean;
  ready: boolean;
  verifiedAt: number;
  /** When the latest successful session check started, on the hub's monotonic clock. */
  checkedAt: number;
  checking?: Promise<boolean>;
}

/** A change this instance received from fan-out, kept so a new connection can replay it. */
interface Received {
  seq: number;
  at: number;
  change: Change;
}

type ChangeEvent = Extract<RealtimeEvent, { type: "change" }>;

const forcesRecheck = (change: Change) => change.domain === "session" || change.domain === "access";

/** Replay rounds before ready; changes still arriving after them make the replay cover nothing. */
const replayRounds = 5;

async function forEachLimited<T>(items: T[], limit: number, run: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) await run(items[next++]!);
    }),
  );
}

function changeEvent(identity: RealtimeReceiver, change: Change): ChangeEvent {
  const event: ChangeEvent = {
    version: 1,
    type: "change",
    id: change.id,
    organizationId: identity.organizationId,
    domain: change.domain,
  };
  if (change.audience[0] === "conversation") event.conversationId = change.audience[1];
  if (change.scope) event.scope = change.scope;
  if (change.messageId) event.messageId = change.messageId;
  if (change.threadId !== undefined) event.threadId = change.threadId;
  if (change.projectId) event.projectId = change.projectId;
  if (change.taskIds) event.taskIds = change.taskIds;
  if (change.entityType) event.entityType = change.entityType;
  if (change.entityId) event.entityId = change.entityId;
  if (change.location !== undefined) event.location = change.location;
  if (change.aspects) event.aspects = change.aspects;
  return event;
}

function relevant(identity: RealtimeReceiver, audience: Readonly<RealtimeAudience>) {
  switch (audience[0]) {
    case "user":
      return audience[1] === realtimeKeys.user(identity.userId)[1];
    case "organization":
      return (
        identity.organizationId !== null &&
        audience[1] === realtimeKeys.organization(identity.organizationId)[1]
      );
    case "actor":
      return (
        identity.organizationId !== null &&
        audience[1] === realtimeKeys.actor(identity.organizationId, audience[2])[1]
      );
    case "entity":
      return (
        identity.organizationId !== null &&
        audience[1] === realtimeKeys.entity(identity.organizationId, audience[2])[1]
      );
    case "conversation":
      return identity.organizationId !== null;
  }
}

export function createRealtimeHub(
  deps: HubDependencies,
  options: {
    maxConnections?: number;
    maxPerUser?: number;
    heartbeatMs?: number;
    sessionCheckMs?: number;
    maxBufferedBytes?: number;
    maxConcurrentChecks?: number;
    /** How long received changes stay replayable. */
    replayMs?: number;
    /** How many received changes the history keeps. */
    historyLimit?: number;
    /** The most change bytes one ready message replays. Clients drop frames over 64 KiB. */
    replayBytes?: number;
    /** A monotonic clock in milliseconds. Replay reports durations on it, never timestamps. */
    now?: () => number;
  } = {},
) {
  const connections = new Set<Connection>();
  const replayMs = options.replayMs ?? 15_000;
  const historyLimit = options.historyLimit ?? 2_000;
  const replayBytes = options.replayBytes ?? 32 * 1024;
  const now = options.now ?? (() => performance.now());
  // Changes in arrival order. Every change that arrived after `coveredFrom()` is still here.
  let history: Received[] = [];
  let received = 0;
  // Fan-out may have missed changes before this; the history covers nothing earlier.
  let availableSince = now();
  let dropped = Number.NEGATIVE_INFINITY;
  const maxConnections = options.maxConnections ?? 1_000;
  const maxPerUser = options.maxPerUser ?? 8;
  const heartbeatMs = options.heartbeatMs ?? 15_000;
  const sessionCheckMs = options.sessionCheckMs ?? 60_000;
  const maxBufferedBytes = options.maxBufferedBytes ?? 64 * 1024;
  const maxConcurrentChecks = options.maxConcurrentChecks ?? 16;
  let stopped = false;
  let available = true;
  const isAvailable = () => available;
  const isStopped = () => stopped;
  let running = false;
  let nextHeartbeat = 0;
  let timer: ReturnType<typeof setInterval> | undefined;

  function remove(connection: Connection, code = 1008, reason = "Reconnect required") {
    if (!connections.delete(connection)) return;
    if (connection.presence) void deps.presence?.close(connection.id);
    connection.transport?.close(code, reason);
    connection.transport?.terminate();
  }

  function prune(at: number) {
    let index = 0;
    while (
      index < history.length &&
      (history.length - index > historyLimit || history[index]!.at < at - replayMs)
    )
      dropped = Math.max(dropped, history[index++]!.at);
    if (index) history = history.slice(index);
  }

  function remember(changes: Change[]) {
    const at = now();
    for (const change of changes) history.push({ seq: ++received, at, change });
    prune(at);
  }

  /** The earliest arrival time from which the history holds every change. */
  function coveredFrom(at: number) {
    prune(at);
    return Math.max(availableSince, dropped, at - replayMs);
  }

  async function check(connection: Connection) {
    const startedAt = Date.now();
    const checkedAt = now();
    const identity = await deps.authenticate(
      connection.headers,
      connection.identity.organizationId,
    );
    if (isStopped() || !connections.has(connection)) return false;
    const current = connection.identity;
    const unchanged =
      identity?.userId === current.userId &&
      identity.organizationId === current.organizationId &&
      identity.actorId === current.actorId;
    if (!unchanged) {
      remove(connection);
      return false;
    }
    connection.verifiedAt = Math.max(connection.verifiedAt, startedAt);
    connection.checkedAt = Math.max(connection.checkedAt, checkedAt);
    return true;
  }

  function revalidate(connection: Connection, forced = false) {
    if (!forced && connection.checking) return connection.checking;
    const pending = check(connection);
    connection.checking = pending;
    const clear = () => {
      if (connection.checking === pending) connection.checking = undefined;
    };
    void pending.then(clear, clear);
    return pending;
  }

  const fresh = (connection: Connection, now = Date.now()) =>
    now - connection.verifiedAt < sessionCheckMs;

  function send(connection: Connection, event: RealtimeEvent) {
    const transport = connection.transport;
    if (!transport) return;
    if (transport.bufferedAmount() > maxBufferedBytes) {
      remove(connection, 1013, "Resync required");
      throw new Error("Realtime backpressure budget exceeded");
    }
    let result: number;
    try {
      result = transport.send(JSON.stringify(event));
    } catch (error) {
      remove(connection, 1011, "Resync required");
      throw error;
    }
    if (result <= 0 || transport.bufferedAmount() > maxBufferedBytes) {
      remove(connection, 1013, "Resync required");
      throw new Error("Realtime send failed");
    }
  }

  /**
   * The accepted changes newest first, within the covered time and the message budget. Durations
   * round down, so the client never trusts a read that started before a change arrived here.
   */
  function replay(connection: Connection, accepted: Received[], at: number): RealtimeReplay {
    let from = coveredFrom(at);
    const changes: RealtimeReplay["changes"] = [];
    let bytes = 0;
    for (const entry of accepted.toSorted((a, b) => b.seq - a.seq)) {
      if (entry.at < from) break;
      const event = {
        ...changeEvent(connection.identity, entry.change),
        ageMs: Math.floor(at - entry.at),
      };
      bytes += JSON.stringify(event).length;
      if (bytes > replayBytes) {
        // What the message cannot carry is not covered: the client reads it again.
        from = Math.max(from, entry.at);
        break;
      }
      changes.push(event);
    }
    return { coveredMs: Math.floor(at - from), changes: changes.toReversed() };
  }

  function markReady(connection: Connection, replayed: RealtimeReplay) {
    send(connection, { version: 1, type: "ready", replay: replayed });
    connection.ready = connections.has(connection);
  }

  /**
   * Sends ready with the changes this connection may have missed before live delivery, checking
   * access now as live delivery would. The last pass and the send run in one synchronous step after
   * the last await, so each change arrives exactly once: in the replay or live.
   */
  async function sendReady(connection: Connection) {
    const accepted = new Map<number, Received>();
    let checked = 0;
    for (let round = 0; round < replayRounds; round++) {
      const pending = history.filter((entry) => entry.seq > checked);
      if (!pending.length) {
        markReady(connection, replay(connection, [...accepted.values()], now()));
        return;
      }
      checked = pending.at(-1)!.seq;
      const candidates = pending.filter(
        ({ change }) =>
          (connection.presence || change.domain !== "presence-preferences") &&
          relevant(connection.identity, change.audience),
      );
      const filters = new Map<string, Promise<AudienceFilter>>();
      for (const { change } of candidates) {
        const key = JSON.stringify(change.audience);
        if (filters.has(key)) continue;
        const filter = deps.recipients(change.audience);
        void filter.catch(() => {});
        filters.set(key, filter);
      }
      for (const entry of candidates) {
        const receives = await filters.get(JSON.stringify(entry.change.audience))!;
        if (receives(connection.identity)) accepted.set(entry.seq, entry);
      }
      // A session check that started before an access change arrived may not show it.
      const recheck = candidates.some(
        (entry) =>
          accepted.has(entry.seq) &&
          forcesRecheck(entry.change) &&
          entry.at >= connection.checkedAt,
      );
      if (recheck && !(await revalidate(connection, true))) return;
      if (isStopped() || !available || !connections.has(connection)) return;
    }
    // Changes kept arriving: cover nothing, so the client reads everything again.
    markReady(connection, { coveredMs: 0, changes: [] });
  }

  return {
    async reserve(headers: Headers, organizationId: string | null, presence = false) {
      if (isStopped() || !isAvailable() || connections.size >= maxConnections)
        throw new Error("Realtime capacity reached");
      const verifiedAt = Date.now();
      const checkedAt = now();
      const identity = await deps.authenticate(headers, organizationId);
      if (!identity) return null;
      if (isStopped() || !isAvailable() || connections.size >= maxConnections)
        throw new Error("Realtime capacity reached");
      let count = 0;
      for (const connection of connections)
        if (connection.identity.userId === identity.userId) count++;
      if (count >= maxPerUser) throw new Error("Realtime capacity reached");
      const connection: Connection = {
        id: crypto.randomUUID(),
        presence,
        identity,
        headers: new Headers(headers),
        expiresAt: Date.now() + 10_000,
        awaitingPong: false,
        ready: false,
        verifiedAt,
        checkedAt,
      };
      connections.add(connection);
      return connection;
    },
    async open(connection: Connection, transport: Transport) {
      if (!connections.has(connection) || isStopped() || !available) {
        transport.close(1008, "Reconnect required");
        transport.terminate();
        return;
      }
      connection.transport = transport;
      try {
        if (fresh(connection) || (await revalidate(connection))) {
          await sendReady(connection);
          if (connection.ready && connection.presence)
            await deps.presence?.open(
              connection.id,
              connection.identity,
              (event) => {
                if (connections.has(connection)) send(connection, event);
              },
              () => remove(connection, 1012, "Resync required"),
            );
        }
      } catch {
        deps.reportFailure();
        remove(connection, 1011, "Service unavailable");
      }
    },
    close(connection: Connection) {
      if (!connections.delete(connection)) return;
      if (connection.presence) void deps.presence?.close(connection.id);
    },
    message(connection: Connection, data: PresenceClientMessage) {
      if (!connection.presence || !deps.presence) {
        remove(connection, 1008, "Client messages are not supported");
        return;
      }
      if (!connections.has(connection) || !connection.ready) return;
      void deps.presence.message(connection.id, data);
    },
    unexpectedMessage(connection: Connection) {
      remove(connection, 1008, "Client messages are not supported");
    },
    pong(connection: Connection) {
      connection.awaitingPong = false;
      if (connection.presence && connections.has(connection))
        void deps.presence?.pong(connection.id);
    },
    setAvailable(value: boolean) {
      // Changes published while fan-out was down never arrived here: start covering again.
      if (value && !available) {
        history = [];
        availableSince = now();
        dropped = Number.NEGATIVE_INFINITY;
      }
      if (!value) history = [];
      available = value;
      if (!value) for (const connection of connections) remove(connection, 1012, "Resync required");
    },
    /** Delivers changes that fan-out received, and keeps them for connections not yet ready. */
    async publish(...changes: Change[]) {
      if (isStopped() || !available) return;
      // Remembered before connections are chosen, in the same step, so a connection that is not
      // ready yet replays the change and one that is ready receives it live.
      remember(changes);
      const candidates: [Connection, Change[]][] = [];
      for (const connection of connections) {
        if (!connection.transport || !connection.ready) continue;
        const matching = changes.filter(
          (change) =>
            (connection.presence || change.domain !== "presence-preferences") &&
            relevant(connection.identity, change.audience),
        );
        if (matching.length) candidates.push([connection, matching]);
      }
      if (!candidates.length) return;
      const filters = new Map<string, Promise<AudienceFilter>>();
      for (const [, matching] of candidates)
        for (const { audience } of matching) {
          const key = JSON.stringify(audience);
          if (filters.has(key)) continue;
          const filter = deps.recipients(audience);
          void filter.catch(() => {});
          filters.set(key, filter);
        }
      await forEachLimited(candidates, maxConcurrentChecks, async ([connection, matching]) => {
        try {
          const received: Change[] = [];
          for (const change of matching) {
            const receives = await filters.get(JSON.stringify(change.audience))!;
            if (receives(connection.identity)) received.push(change);
          }
          if (!received.length) return;
          const forced = received.some(forcesRecheck);
          if ((forced || !fresh(connection)) && !(await revalidate(connection, forced))) return;
          for (const change of received) {
            if (isStopped() || !available || !connections.has(connection)) return;
            send(connection, changeEvent(connection.identity, change));
          }
        } catch {
          remove(connection, 1012, "Resync required");
          deps.reportFailure();
        }
      });
    },
    async tick(now = Date.now()) {
      if (running || isStopped()) return;
      running = true;
      try {
        if (now >= nextHeartbeat) {
          nextHeartbeat = now + heartbeatMs;
          await forEachLimited([...connections], maxConcurrentChecks, async (connection) => {
            if (!connections.has(connection)) return;
            if (!connection.transport || !connection.ready) {
              if (now >= connection.expiresAt) remove(connection);
              return;
            }
            if (connection.awaitingPong) {
              remove(connection, 1001, "Heartbeat timeout");
              return;
            }
            try {
              if (fresh(connection, now) || (await revalidate(connection))) {
                connection.awaitingPong = true;
                connection.transport.ping();
              }
            } catch {
              remove(connection, 1012, "Resync required");
              deps.reportFailure();
            }
          });
        }
      } catch {
        deps.reportFailure();
      } finally {
        running = false;
      }
    },
    start() {
      if (timer || isStopped()) return;
      timer = setInterval(() => void this.tick(), Math.min(heartbeatMs, 10_000));
      timer.unref();
    },
    stop() {
      stopped = true;
      if (timer) clearInterval(timer);
      timer = undefined;
      for (const connection of connections) remove(connection, 1001, "Server stopping");
    },
    get size() {
      return connections.size;
    },
  };
}

export type RealtimeHub = ReturnType<typeof createRealtimeHub>;
