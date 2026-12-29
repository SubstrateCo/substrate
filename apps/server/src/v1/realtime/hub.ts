import { compatibilityPolicy } from "@substrate/contracts/compatibility";
import { desktopOrigin } from "@substrate/contracts/desktop/links";
import { realtimeCursor, realtimeHeartbeatMs, realtimeKeys } from "@substrate/contracts/realtime";
import type {
  RealtimeAudience,
  RealtimeClientMessage,
  RealtimeDomain,
  RealtimeEvent,
  RealtimeMessage,
  RealtimeReplay,
  RealtimeScope,
  RealtimeView,
  RecordDetail,
  TaskChangeAspect,
} from "@substrate/contracts/realtime";
import type { AudienceFilter, RealtimeReceiver } from "@substrate/database/realtime";
import type { HeldView } from "@substrate/database/trusted";

import { BackgroundWorkError } from "../../shared/background-work-error";
import { changesIdentity } from "../../shared/workspace-changes";
import type { PresenceRealtime } from "../presence/realtime";
import { Clock, Effect, Exit, Fiber, FiberSet, Scope } from "effect";

export interface Change extends Partial<RecordDetail> {
  availabilityObject?: Extract<RealtimeEvent, { type: "change" }>["availabilityObject"];
  id: string;
  audience: Readonly<RealtimeAudience>;
  domain: RealtimeDomain;
  conversationId?: string;
  scope?: RealtimeScope;
  messageId?: string;
  threadId?: string | null;
  actorId?: string;
  emoji?: string;
  projectId?: string;
  taskIds?: string[];
  taskAspects?: TaskChangeAspect[];
  workOrganizationId?: string;
}

export interface Transport {
  send(data: string): number;
  close(code: number, reason: string): void;
  terminate(): void;
  ping(): void;
  bufferedAmount(): number;
}

/** A receiver whose session was checked, with the session's expiry in epoch milliseconds. */
type AuthenticatedReceiver = RealtimeReceiver & {
  sessionExpiresAt?: number;
  device?: { deviceId: string; organizationIds: string[] };
};

export interface HubDependencies {
  authenticate(
    headers: Headers,
    organizationId: string | null,
  ): Promise<AuthenticatedReceiver | null>;
  /** The filter must be exact for `candidates`, the only receivers it is asked about. */
  recipients(
    audience: Readonly<RealtimeAudience>,
    candidates: readonly RealtimeReceiver[],
  ): Promise<AudienceFilter>;
  reportFailure(): void;
  presence?: PresenceRealtime;
  /** Keeps and ends the viewing leases that connections hold (messaging_read_positions). */
  viewing?: {
    /** Resolves to the number of leases it kept. */
    extend(views: HeldView[]): Promise<number>;
    /** Resolves to the number of leases it ended. */
    end(views: HeldView[]): Promise<number>;
  };
}

interface Connection {
  id: string;
  presence: boolean;
  identity: AuthenticatedReceiver;
  headers: Headers;
  transport?: Transport;
  expiresAt: number;
  awaitingPong: boolean;
  ready: boolean;
  verifiedAt: number;
  /** The checked session's expiry: the next heartbeat after it checks the session again. */
  sessionExpiresAt: number;
  /** What the client shows in front, from its last `viewing` message. */
  views: RealtimeView[];
  /** When the client last answered a ping, sent a message or became ready, in epoch milliseconds. */
  heardAt: number;
  /** When the latest successful session check started, on the hub's monotonic clock. */
  checkedAt: number;
  checking?: Fiber.Fiber<boolean, BackgroundWorkError>;
  /** Where the client's previous connection stopped, when it asked to resume. */
  resume?: { stream: string; seq: number };
  /**
   * The first sequence number of each published batch still being delivered to this connection.
   * Every change before the smallest is either sent or not for this connection.
   */
  delivering: Set<number>;
}

/** A change this instance received from fan-out, kept so a new connection can replay it. */
interface Received {
  seq: number;
  at: number;
  change: Change;
}

type ChangeEvent = Extract<RealtimeEvent, { type: "change" }>;

// Organization hints include its deletion, which ends its members' workspaces. An access hint
// rechecks only when it names a person: other access hints name grants, not sessions.
const forcesRecheck = (change: Change) => change.domain !== "profile" && changesIdentity(change);

/** A cursor is `<stream>:<sequence>`. One of another shape resumes nothing. */
function parseCursor(text: string) {
  if (!realtimeCursor.safeParse(text).success) return undefined;
  const split = text.lastIndexOf(":");
  return { stream: text.slice(0, split), seq: Number(text.slice(split + 1)) };
}

const viewKey = (view: RealtimeView) => `${view.conversationId}:${view.threadId ?? ""}`;

/**
 * A connection keeps its viewing leases alive while it answered within this window. The hub
 * extends them on every tick (10 s) by heldViewingSeconds (20 s), so a connection that goes
 * silent leaves them at most 45 s after its last answer, as the 30 s HTTP renewal did.
 */
const heldViewWindowMs = 25_000;

/** Replay rounds before ready; changes still arriving after them make the replay cover nothing. */
const replayRounds = 5;

function forEachLimited<T>(items: T[], limit: number, run: (item: T) => Promise<void>) {
  return Effect.runPromise(
    Effect.forEach(items, (item) => Effect.promise(() => run(item)), {
      concurrency: limit,
      discard: true,
    }),
  );
}

function changeEvent(identity: AuthenticatedReceiver, change: Change): ChangeEvent {
  const event: ChangeEvent = {
    version: 1,
    type: "change",
    id: change.id,
    organizationId: identity.organizationId,
    domain: change.domain,
  };
  if (identity.device) return { ...event, workOrganizationId: change.workOrganizationId };
  if (change.audience[0] === "conversation") event.conversationId = change.audience[1];
  else if (change.conversationId) event.conversationId = change.conversationId;
  if (change.scope) event.scope = change.scope;
  if (change.messageId) event.messageId = change.messageId;
  if (change.threadId !== undefined) event.threadId = change.threadId;
  if (change.actorId) event.actorId = change.actorId;
  if (change.emoji) event.emoji = change.emoji;
  if (change.projectId) event.projectId = change.projectId;
  if (change.availabilityObject) event.availabilityObject = change.availabilityObject;
  if (change.taskIds) event.taskIds = change.taskIds;
  if (change.taskAspects) event.taskAspects = change.taskAspects;
  if (change.entityType) event.entityType = change.entityType;
  if (change.entityId) event.entityId = change.entityId;
  if (change.location !== undefined) event.location = change.location;
  if (change.aspects) event.aspects = change.aspects;
  if (change.workOrganizationId) event.workOrganizationId = change.workOrganizationId;
  return event;
}

function receivesChange(identity: AuthenticatedReceiver, change: Change) {
  if (identity.device) {
    const ownerHint =
      ["agent-work", "agents", "organization"].includes(change.domain) &&
      change.audience[0] === "user" &&
      change.audience[1] === identity.userId;
    const granted = change.workOrganizationId
      ? identity.device.organizationIds.includes(change.workOrganizationId)
      : change.domain !== "agent-work" && identity.device.organizationIds.length > 0;
    const workspace =
      identity.organizationId === null ||
      !change.workOrganizationId ||
      identity.organizationId === change.workOrganizationId;
    return ownerHint && granted && workspace;
  }
  return relevant(identity, change.audience);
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
        audience[1] === identity.organizationId &&
        audience[2] === identity.actorId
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
    /** How long received changes stay replayable to a new connection. */
    replayMs?: number;
    /** How long received changes stay replayable to a connection that resumes. */
    resumeMs?: number;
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
  // Ably resumes within 2 minutes; a longer gap reads everything again.
  const resumeMs = Math.max(replayMs, options.resumeMs ?? 120_000);
  const instanceId = crypto.randomUUID();
  let streamEpoch = 0;
  const stream = () => `${instanceId}.${streamEpoch}`;
  let droppedSeq = 0;
  const historyLimit = options.historyLimit ?? 2_000;
  const replayBytes = options.replayBytes ?? 32 * 1024;
  const now = options.now ?? (() => performance.now());
  let history: Received[] = [];
  let received = 0;
  let availableSince = now();
  let dropped = Number.NEGATIVE_INFINITY;
  const maxConnections = options.maxConnections ?? 1_000;
  const maxPerUser = options.maxPerUser ?? 8;
  const heartbeatMs = options.heartbeatMs ?? realtimeHeartbeatMs;
  const sessionCheckMs = options.sessionCheckMs ?? 5 * 60_000;
  const maxBufferedBytes = options.maxBufferedBytes ?? 64 * 1024;
  const maxConcurrentChecks = options.maxConcurrentChecks ?? 16;
  let stopped = false;
  let available = true;
  const isAvailable = () => available;
  const isStopped = () => stopped;
  let running = false;
  let nextHeartbeat = 0;
  const clock = Effect.runSync(Clock.Clock);
  const scope = Scope.makeUnsafe("parallel");
  const cleanup = Effect.runSync(FiberSet.make<void, never>().pipe(Scope.provide(scope)));
  let started = false;
  let stopping: Promise<void> | undefined;

  function trackCleanup(work: Promise<unknown> | undefined) {
    if (!work) return;
    const task = Effect.tryPromise({
      try: () => work,
      catch: (cause) => new BackgroundWorkError({ cause }),
    }).pipe(
      Effect.asVoid,
      Effect.catch(() => Effect.sync(() => deps.reportFailure())),
    );
    FiberSet.addUnsafe(cleanup, Effect.runFork(task));
  }

  /**
   * The leases of these views, except where another connection of the same person on this
   * instance still views them. Another instance cannot be seen: its reader re-reads when its pane
   * then shows unread, as when another device's pane closed.
   */
  function heldBy(connection: Connection, views: RealtimeView[]): HeldView[] {
    const actorEntityId = connection.identity.actorId;
    if (!actorEntityId) return [];
    const kept = new Set(
      [...connections]
        .filter((other) => other !== connection && other.identity.actorId === actorEntityId)
        .flatMap((other) => other.views.map(viewKey)),
    );
    return views.flatMap((view) => (kept.has(viewKey(view)) ? [] : [{ actorEntityId, ...view }]));
  }
  function endViews(connection: Connection, views: RealtimeView[]) {
    const ended = heldBy(connection, views);
    if (ended.length) trackCleanup(deps.viewing?.end(ended));
  }

  /** Keeps alive, in one statement, the leases of every connection here that answered lately. */
  async function extendViews(at: number) {
    const held = new Map<string, HeldView>();
    for (const connection of connections) {
      const actorEntityId = connection.identity.actorId;
      if (!actorEntityId || !connection.ready || at - connection.heardAt > heldViewWindowMs)
        continue;
      for (const view of connection.views)
        held.set(`${actorEntityId}:${viewKey(view)}`, { actorEntityId, ...view });
    }
    if (!held.size || !deps.viewing) return;
    try {
      await deps.viewing.extend([...held.values()]);
    } catch {
      // A lease that lapsed meanwhile is read again by its pane.
      deps.reportFailure();
    }
  }

  function detach(connection: Connection, disconnected = false) {
    if (!connections.delete(connection)) return false;
    endViews(connection, connection.views);
    if (connection.presence) trackCleanup(deps.presence?.close(connection.id, disconnected));
    return true;
  }

  function remove(connection: Connection, code = 1008, reason = "Reconnect required") {
    if (!detach(connection, code !== 1008)) return;
    connection.transport?.close(code, reason);
    connection.transport?.terminate();
  }

  function prune(at: number) {
    let index = 0;
    while (
      index < history.length &&
      (history.length - index > historyLimit || history[index]!.at < at - resumeMs)
    ) {
      dropped = Math.max(dropped, history[index]!.at);
      droppedSeq = Math.max(droppedSeq, history[index++]!.seq);
    }
    if (index) history = history.slice(index);
  }

  /** Remembers a published batch and returns the sequence number of its first change. */
  function remember(changes: Change[]) {
    const at = now();
    const first = received + 1;
    for (const change of changes) history.push({ seq: ++received, at, change });
    prune(at);
    return first;
  }

  /** The earliest arrival time from which the history holds every change. */
  function coveredFrom(at: number) {
    prune(at);
    return Math.max(availableSince, dropped, at - replayMs);
  }

  /**
   * Where this connection's delivery stands: every change up to the sequence number is sent or not
   * for it. A batch still being checked holds it back, so a later batch sent first never moves it
   * past a change that may still be sent.
   */
  function cursor(connection: Connection) {
    const seq = connection.delivering.size ? Math.min(...connection.delivering) - 1 : received;
    return `${stream()}:${seq}`;
  }

  /** Whether the history still holds every change after the client's resume point. */
  function canResume(resume: Connection["resume"]) {
    return (
      !!resume && resume.stream === stream() && resume.seq <= received && droppedSeq <= resume.seq
    );
  }

  const check = Effect.fnUntraced(function* (connection: Connection) {
    const startedAt = yield* Clock.currentTimeMillis;
    const checkedAt = now();
    const identity = yield* Effect.tryPromise({
      try: () => deps.authenticate(connection.headers, connection.identity.organizationId),
      catch: (cause) => new BackgroundWorkError({ cause }),
    });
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
    connection.sessionExpiresAt = identity.sessionExpiresAt ?? Infinity;
    connection.identity = identity;
    connection.checkedAt = Math.max(connection.checkedAt, checkedAt);
    return true;
  });

  async function revalidate(connection: Connection, forced = false) {
    if (isStopped() || !connections.has(connection)) return false;
    let pending = connection.checking;
    if (forced || !pending) {
      pending = Effect.runSync(
        check(connection).pipe(Effect.forkIn(scope, { startImmediately: true })),
      );
      connection.checking = pending;
      pending.addObserver(() => {
        if (connection.checking === pending) connection.checking = undefined;
      });
    }
    const result = await Effect.runPromise(Fiber.await(pending));
    if (isStopped() || !connections.has(connection)) return false;
    if (Exit.isFailure(result)) throw new Error("Realtime session check failed");
    return result.value;
  }

  const fresh = (connection: Connection, now = clock.currentTimeMillisUnsafe()) =>
    now - connection.verifiedAt < sessionCheckMs && now < connection.sessionExpiresAt;

  function send(connection: Connection, event: RealtimeMessage) {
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
        from = Math.max(from, entry.at);
        break;
      }
      changes.push(event);
    }
    return { coveredMs: Math.floor(at - from), changes: changes.toReversed() };
  }

  /**
   * Every accepted change after the resume point, oldest first, or nothing when the history lost
   * part of it or one message cannot carry it all.
   */
  function resumeReplay(connection: Connection, accepted: Received[], at: number) {
    if (!canResume(connection.resume)) return undefined;
    const changes: RealtimeReplay["changes"] = [];
    let bytes = 0;
    for (const entry of accepted.toSorted((a, b) => a.seq - b.seq)) {
      const event = {
        ...changeEvent(connection.identity, entry.change),
        ageMs: Math.floor(at - entry.at),
      };
      bytes += JSON.stringify(event).length;
      if (bytes > replayBytes) return undefined;
      changes.push(event);
    }
    return { coveredMs: 0, changes };
  }

  function markReady(connection: Connection, replayed: RealtimeReplay, resumed = false) {
    const ready: Extract<RealtimeMessage, { type: "ready" }> = {
      version: 1,
      type: "ready",
      compatibility: compatibilityPolicy,
      replay: replayed,
      cursor: cursor(connection),
    };
    if (resumed) ready.resumed = true;
    send(connection, ready);
    connection.ready = connections.has(connection);
    connection.heardAt = clock.currentTimeMillisUnsafe();
  }

  /**
   * Sends ready with the changes this connection may have missed before live delivery, checking
   * access now as live delivery would. The last pass and the send run in one synchronous step after
   * the last await, so each change arrives exactly once: in the replay or live.
   *
   * A connection that resumes on this stream, with the history unbroken since its resume point,
   * gets every accepted change after that point and `resumed`: its client missed nothing else.
   * Otherwise it gets the changes within the replay window, and its client reads everything.
   */
  async function sendReady(connection: Connection) {
    const accepted = new Map<number, Received>();
    const resuming = canResume(connection.resume);
    const from = coveredFrom(now());
    let checked = resuming
      ? connection.resume!.seq
      : (history.find((entry) => entry.at >= from)?.seq ?? received + 1) - 1;
    for (let round = 0; round < replayRounds; round++) {
      const pending = history.filter((entry) => entry.seq > checked);
      if (!pending.length) {
        const at = now();
        const changes = [...accepted.values()].filter(({ change }) =>
          receivesChange(connection.identity, change),
        );
        const resumed = resuming ? resumeReplay(connection, changes, at) : undefined;
        if (resumed) markReady(connection, resumed, true);
        else if (resuming) markReady(connection, { coveredMs: 0, changes: [] });
        else markReady(connection, replay(connection, changes, at));
        return;
      }
      checked = pending.at(-1)!.seq;
      const candidates = pending.filter(
        ({ change }) =>
          (connection.presence || change.domain !== "presence-preferences") &&
          receivesChange(connection.identity, change),
      );
      const filters = new Map<string, Promise<AudienceFilter>>();
      for (const { change } of candidates) {
        const key = JSON.stringify(change.audience);
        if (filters.has(key)) continue;
        const filter = deps.recipients(change.audience, [connection.identity]);
        void filter.catch(() => {});
        filters.set(key, filter);
      }
      for (const entry of candidates) {
        const receives = await filters.get(JSON.stringify(entry.change.audience))!;
        if (receives(connection.identity)) accepted.set(entry.seq, entry);
      }
      const recheck =
        !!connection.identity.device ||
        candidates.some(
          (entry) =>
            accepted.has(entry.seq) &&
            forcesRecheck(entry.change) &&
            entry.at >= connection.checkedAt,
        );
      if (recheck && !(await revalidate(connection, true))) return;
      if (isStopped() || !available || !connections.has(connection)) return;
    }
    markReady(connection, { coveredMs: 0, changes: [] });
  }

  return {
    async reserve(
      headers: Headers,
      organizationId: string | null,
      presence = false,
      /** The `cursor` the client last received, from `realtimeCursor`. */
      resume?: string,
    ) {
      if (isStopped() || !isAvailable() || connections.size >= maxConnections)
        throw new Error("Realtime capacity reached");
      const verifiedAt = clock.currentTimeMillisUnsafe();
      const checkedAt = now();
      const identity = await deps.authenticate(headers, organizationId);
      if (!identity) return null;
      if (identity.device && presence) return null;
      if (isStopped() || !isAvailable() || connections.size >= maxConnections)
        throw new Error("Realtime capacity reached");
      let count = 0;
      for (const connection of connections)
        if (connection.identity.userId === identity.userId) count++;
      if (count >= maxPerUser) throw new Error("Realtime capacity reached");
      const connection: Connection = {
        id:
          headers.get("origin") === desktopOrigin
            ? `desktop:${crypto.randomUUID()}`
            : crypto.randomUUID(),
        presence,
        identity,
        headers: new Headers(headers),
        expiresAt: clock.currentTimeMillisUnsafe() + 10_000,
        awaitingPong: false,
        ready: false,
        verifiedAt,
        sessionExpiresAt: identity.sessionExpiresAt ?? Infinity,
        checkedAt,
        delivering: new Set(),
        views: [],
        heardAt: 0,
      };
      if (resume) connection.resume = parseCursor(resume);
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
        if (
          (!connection.identity.device && fresh(connection)) ||
          (await revalidate(connection, !!connection.identity.device))
        ) {
          await sendReady(connection);
          if (connections.has(connection) && connection.ready && connection.presence)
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
    close(connection: Connection, disconnected = false) {
      detach(connection, disconnected);
    },
    message(connection: Connection, data: RealtimeClientMessage) {
      if (connection.identity.device) {
        remove(connection, 1008, "Client messages are not supported");
        return;
      }
      if (data.type === "viewing") {
        if (!connections.has(connection) || !connection.ready) return;
        connection.heardAt = clock.currentTimeMillisUnsafe();
        const next = new Set(data.views.map(viewKey));
        endViews(
          connection,
          connection.views.filter((view) => !next.has(viewKey(view))),
        );
        connection.views = data.views;
        return;
      }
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
      connection.heardAt = clock.currentTimeMillisUnsafe();
      if (connection.presence && connections.has(connection))
        void deps.presence?.pong(connection.id);
    },
    setAvailable(value: boolean) {
      if (value && !available) {
        history = [];
        availableSince = now();
        dropped = Number.NEGATIVE_INFINITY;
      }
      if (!value) {
        history = [];
        streamEpoch++;
        droppedSeq = received;
      }
      available = value;
      if (!value) for (const connection of connections) remove(connection, 1012, "Resync required");
    },
    /** Delivers changes that fan-out received, and keeps them for connections not yet ready. */
    async publish(...changes: Change[]) {
      if (isStopped() || !available) return;
      const first = remember(changes);
      const candidates: [Connection, Change[]][] = [];
      for (const connection of connections) {
        if (!connection.transport || !connection.ready) continue;
        const matching = changes.filter(
          (change) =>
            (connection.presence || change.domain !== "presence-preferences") &&
            receivesChange(connection.identity, change),
        );
        if (!matching.length) continue;
        candidates.push([connection, matching]);
        connection.delivering.add(first);
      }
      if (!candidates.length) return;
      const audiences = new Map<
        string,
        { audience: Readonly<RealtimeAudience>; receivers: RealtimeReceiver[] }
      >();
      for (const [connection, matching] of candidates)
        for (const { audience } of matching) {
          const key = JSON.stringify(audience);
          const entry = audiences.get(key) ?? { audience, receivers: [] };
          entry.receivers.push(connection.identity);
          audiences.set(key, entry);
        }
      const filters = new Map<string, Promise<AudienceFilter>>();
      for (const [key, { audience, receivers }] of audiences) {
        const filter = deps.recipients(audience, receivers);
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
          const forced = !!connection.identity.device || received.some(forcesRecheck);
          if ((forced || !fresh(connection)) && !(await revalidate(connection, forced))) return;
          for (const change of received) {
            if (!receivesChange(connection.identity, change)) continue;
            if (isStopped() || !available || !connections.has(connection)) return;
            send(connection, {
              ...changeEvent(connection.identity, change),
              cursor: cursor(connection),
            });
          }
        } catch {
          remove(connection, 1012, "Resync required");
          deps.reportFailure();
        } finally {
          connection.delivering.delete(first);
        }
      });
    },
    async tick(now = clock.currentTimeMillisUnsafe()) {
      if (running || isStopped()) return;
      running = true;
      try {
        await extendViews(now);
        if (!isStopped() && now >= nextHeartbeat) {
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
                if (!connections.has(connection)) return;
                connection.awaitingPong = true;
                connection.transport.ping();
                // Browsers cannot see pings; clients end a socket that stays silent. The cursor
                // keeps the client's resume point recent while no change reaches it.
                send(connection, {
                  version: 1,
                  type: "heartbeat",
                  cursor: cursor(connection),
                  compatibility: compatibilityPolicy,
                });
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
      if (started || isStopped()) return;
      started = true;
      const tick = () => this.tick();
      const interval = Math.min(heartbeatMs, 10_000);
      Effect.runSync(
        Effect.gen(function* () {
          for (;;) {
            yield* Effect.sleep(interval);
            yield* Effect.promise(tick).pipe(Effect.uninterruptible);
          }
        }).pipe(Effect.forkIn(scope)),
      );
    },
    stop() {
      if (stopping) return stopping;
      stopped = true;
      for (const connection of connections) remove(connection, 1001, "Server stopping");
      stopping = Effect.runPromise(
        FiberSet.awaitEmpty(cleanup).pipe(Effect.ensuring(Scope.close(scope, Exit.void))),
      );
      return stopping;
    },
    get size() {
      return connections.size;
    },
  };
}

export type RealtimeHub = ReturnType<typeof createRealtimeHub>;
