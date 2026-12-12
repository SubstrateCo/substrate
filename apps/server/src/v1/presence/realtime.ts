import {
  type PresenceClientMessage,
  type PresenceActivity,
  type PresenceEvent,
  type PresenceState,
} from "@substrate/contracts/presence";
import type { RealtimeEvent, RealtimeHintTarget } from "@substrate/contracts/realtime";
import type { RealtimeReceiver } from "@substrate/database/realtime";
import {
  authorizedPresencePeople,
  readPresenceAvailability,
  usersInCall,
  type Database,
} from "@substrate/database/trusted";

import { BackgroundWorkError } from "../../shared/background-work-error";
import { createPeerWorker, type PeerError } from "./peer-worker";
import { presenceCheckMs, presenceDeadlineMs } from "./store/lease-script";
import type { PresencePublication, PresenceStore } from "./store/store";
import type { PresenceInterests } from "./subscription";
import { Clock, Effect, Fiber, Scope } from "effect";

/** What a watcher sees of a person: their state, and whether they are in a call beside it. */
interface PresenceStatus {
  state: PresenceState;
  inCall: boolean;
}
type WatchedPerson = Awaited<ReturnType<typeof authorizedPresencePeople>>[number];

interface Peer {
  id: string;
  person: { userId: string; organizationId: string | null };
  send(event: RealtimeEvent): void;
  fail(): void;
  activity: PresenceActivity;
  requested: string[];
  states: Map<string, PresenceStatus>;
  users: Set<string>;
  people: WatchedPerson[];
  /** When the read of `people` started. */
  peopleReadAt: number;
  sequence: number;
  renewedAt: number;
  watchCheckedAt: number;
  watchPending: boolean;
  preferenceSignature?: string;
  worker: ReturnType<typeof createPeerWorker>;
  retained: boolean;
  closed: boolean;
  window: number;
  messages: number;
}

const isClosed = (peer: Peer) => peer.closed;
/** What a watcher sees of a person whose presence it may not see: offline and in no call. */
const hidden: PresenceStatus = { state: "offline", inCall: false };
const differs = (previous: PresenceStatus | undefined, next: PresenceStatus) =>
  previous?.state !== next.state || previous.inCall !== next.inCall;

/** A person as a watcher sees them: hidden unless they share with the watcher's workspace. */
function statusFor(person: WatchedPerson, organizationId: string, state: PresenceState) {
  const visible =
    person.preferences.sharing &&
    (person.organizationId === organizationId || person.preferences.partnerSharing);
  if (!visible) return hidden;
  return { state, inCall: person.inCall && person.preferences.mode !== "offline" };
}

function presenceEvent(organizationId: string, updates: [string, PresenceStatus][]): PresenceEvent {
  const event: PresenceEvent = {
    version: 1,
    type: "presence",
    organizationId,
    entries: updates.map(([actorId, status]) => [actorId, status.state]),
  };
  const calls = updates.flatMap(([actorId, status]) => (status.inCall ? [actorId] : []));
  if (calls.length) event.calls = calls;
  return event;
}

function dependency<T>(run: () => Promise<T>) {
  return Effect.tryPromise({ try: run, catch: (cause) => new BackgroundWorkError({ cause }) });
}

function readWithinFreshness<T>(read: () => Promise<T>) {
  return dependency(read).pipe(Effect.timeout(10_000));
}

/**
 * Whether a change can alter who sees whose presence: workspace membership and sessions
 * (`organization`, `session`), and access changes sent to a person, a conversation or a whole
 * workspace (membership, conversation participants, connections and shared channels). Access to
 * one record (`entity` and `actor` audiences: grants, moves, deletions) never changes presence.
 */
export function changesPresenceVisibility(change: RealtimeHintTarget) {
  if (change.domain === "organization" || change.domain === "session") return true;
  return (
    change.domain === "access" && change.audience[0] !== "entity" && change.audience[0] !== "actor"
  );
}

export function createPresenceRealtime(
  db: Database,
  store: PresenceStore,
  interests?: PresenceInterests,
  sharedReads = Scope.makeUnsafe(),
) {
  const peers = new Map<string, Peer>();
  const watchers = new Map<string, Set<Peer>>();
  const owners = new Map<string, Set<Peer>>();
  type Availability = Awaited<ReturnType<typeof readPresenceAvailability>>;
  const availability = new Map<string, Availability>();
  const checkedOrganizations = new Map<string, Set<string>>();
  const clock = Effect.runSync(Clock.Clock);
  const refreshing = new Map<string, Fiber.Fiber<Availability, PeerError>>();
  const awayExpired = (stored: Availability) =>
    stored.preferences.mode === "away" &&
    stored.preferences.expiresAt !== null &&
    Date.parse(stored.preferences.expiresAt) <= clock.currentTimeMillisUnsafe();
  function preferenceSignature(peer: Peer, stored: Availability) {
    const expired = awayExpired(stored);
    const workspace = stored.workspaces.find(
      (row) => row.organizationId === peer.person.organizationId,
    );
    return JSON.stringify([
      expired ? "automatic" : stored.preferences.mode,
      expired ? null : stored.preferences.expiresAt,
      workspace?.sharing ?? true,
      workspace?.partnerSharing ?? true,
    ]);
  }
  /** Tells each owner connection whose effective preferences changed to read them again. */
  function notifyOwners(userId: string, stored: Availability) {
    for (const peer of owners.get(userId) ?? []) {
      const signature = preferenceSignature(peer, stored);
      const changed =
        peer.preferenceSignature !== undefined && peer.preferenceSignature !== signature;
      peer.preferenceSignature = signature;
      if (changed && !isClosed(peer)) {
        try {
          peer.send({
            version: 1,
            type: "change",
            id: crypto.randomUUID(),
            organizationId: peer.person.organizationId,
            domain: "presence-preferences",
          });
        } catch {
          peer.fail();
        }
      }
    }
  }
  const preferences = Effect.fnUntraced(function* (
    userId: string,
    force = false,
  ): Effect.fn.Return<Availability, PeerError> {
    const organizationIds = [
      ...new Set(
        [...(owners.get(userId) ?? [])].flatMap((peer) =>
          peer.person.organizationId ? [peer.person.organizationId] : [],
        ),
      ),
    ];
    const cached = availability.get(userId);
    const fresh =
      cached &&
      clock.currentTimeMillisUnsafe() - cached.checkedAt < presenceCheckMs &&
      organizationIds.every((id) => checkedOrganizations.get(userId)?.has(id));
    if (!force && fresh) return cached;
    let pending = refreshing.get(userId);
    if (force && pending) {
      yield* Fiber.join(pending);
      pending = refreshing.get(userId);
    }
    if (!pending) {
      // One device disconnecting must not interrupt a read shared by other devices.
      pending = yield* Effect.forkIn(
        readWithinFreshness(() => readPresenceAvailability(db, userId, organizationIds)).pipe(
          Effect.tap((stored) =>
            Effect.sync(() => {
              if (owners.has(userId) || watchers.has(userId)) {
                availability.set(userId, stored);
                checkedOrganizations.set(userId, new Set(organizationIds));
              }
              notifyOwners(userId, stored);
            }),
          ),
          Effect.ensuring(
            Effect.sync(() => {
              refreshing.delete(userId);
            }),
          ),
        ),
        sharedReads,
      );
      refreshing.set(userId, pending);
    }
    const stored = yield* Fiber.join(pending);
    if (
      organizationIds.some((id) => !checkedOrganizations.get(userId)?.has(id)) &&
      owners.has(userId)
    )
      return yield* preferences(userId);
    return stored;
  });
  function add(index: Map<string, Set<Peer>>, userId: string, peer: Peer) {
    const group = index.get(userId) ?? new Set<Peer>();
    group.add(peer);
    index.set(userId, group);
  }
  function remove(index: Map<string, Set<Peer>>, userId: string, peer: Peer) {
    const group = index.get(userId);
    group?.delete(peer);
    if (!group?.size) index.delete(userId);
    if (!owners.has(userId) && !watchers.has(userId)) {
      availability.delete(userId);
      checkedOrganizations.delete(userId);
    }
  }
  function enqueue(peer: Peer, run: () => Effect.fn.Return<void, PeerError>) {
    return peer.worker.enqueue(Effect.gen(run));
  }
  const lease = Effect.fnUntraced(function* (peer: Peer, operation: "open" | "renew" | "close") {
    const previous = availability.get(peer.person.userId);
    const stored = operation === "close" ? undefined : yield* preferences(peer.person.userId);
    yield* dependency(() =>
      store.mutate(
        peer.person,
        operation,
        peer.id,
        ++peer.sequence,
        peer.activity,
        operation === "open" || stored !== previous ? stored : undefined,
      ),
    ).pipe(Effect.uninterruptible);
    peer.renewedAt = yield* Clock.currentTimeMillis;
  });
  const release = Effect.fnUntraced(function* (peer: Peer) {
    if (interests) {
      const releases = [...peer.users].map((id) => () => interests.release(id, "state"));
      if (peer.retained) releases.push(() => interests.release(peer.person.userId, "preferences"));
      yield* Effect.forEach(releases, (run) => dependency(run).pipe(Effect.ignore), {
        concurrency: "unbounded",
        discard: true,
      });
    }
    peer.users.clear();
    yield* lease(peer, "close");
  });
  /**
   * Sends the peer the states it lacks. `force` resends every watched person; `userId` limits the
   * reads to that person and `added` to newly watched actors, unless a full recheck is due.
   */
  const snapshot = Effect.fnUntraced(function* (
    peer: Peer,
    force = false,
    userId?: string,
    added?: ReadonlySet<string>,
  ) {
    const organizationId = peer.person.organizationId;
    if (!organizationId) return;
    const checkedAt = yield* Clock.currentTimeMillis;
    const due = checkedAt - peer.watchCheckedAt >= presenceCheckMs;
    const full = force || due || (!userId && !added);
    const people = yield* readWithinFreshness(() =>
      authorizedPresencePeople(
        db,
        {
          userId: peer.person.userId,
          organizationId,
        },
        peer.requested,
      ),
    );
    if (isClosed(peer)) return;
    if (full) peer.watchCheckedAt = checkedAt;
    const authorized = new Map(people.map((person) => [person.actorId, person]));
    peer.people = people;
    peer.peopleReadAt = checkedAt;
    const users = new Set(people.map((person) => person.userId));
    for (const userId of users)
      if (!peer.users.has(userId)) {
        peer.users.add(userId);
        add(watchers, userId, peer);
        if (interests)
          yield* dependency(() => interests.retain(userId, "state")).pipe(Effect.uninterruptible);
        if (isClosed(peer)) return;
      }
    for (const userId of peer.users)
      if (!users.has(userId)) {
        peer.users.delete(userId);
        remove(watchers, userId, peer);
        if (interests)
          yield* dependency(() => interests.release(userId, "state")).pipe(Effect.uninterruptible);
      }
    const updates: [string, PresenceStatus][] = [];
    for (const id of peer.states.keys())
      if (!authorized.has(id)) {
        updates.push([id, hidden]);
        peer.states.delete(id);
      }
    const shown = people.filter(
      (person) => full || (userId ? person.userId === userId : !!added?.has(person.actorId)),
    );
    const reads = new Map<string, WatchedPerson>();
    for (const person of shown) if (!reads.has(person.userId)) reads.set(person.userId, person);
    const globalStates = new Map(
      yield* Effect.forEach(
        reads,
        ([id, person]) =>
          dependency(() => store.mutate(person, "read", "", 0, "away", person)).pipe(
            Effect.map((state) => [id, state] as const),
          ),
        { concurrency: "unbounded" },
      ),
    );
    for (const person of shown) {
      const status = statusFor(person, organizationId, globalStates.get(person.userId)!);
      if (force || differs(peer.states.get(person.actorId), status))
        updates.push([person.actorId, status]);
      peer.states.set(person.actorId, status);
    }
    if (isClosed(peer)) return;
    if (force || updates.length) peer.send(presenceEvent(organizationId, updates));
  });
  const refreshPreferences = Effect.fnUntraced(function* (userId: string) {
    if (!watchers.has(userId) && !owners.has(userId)) return;
    const stored = yield* preferences(userId, true);
    if (!watchers.has(userId) && !owners.has(userId)) return;
    // A store "read" also applies the new preferences and publishes transitions.
    yield* dependency(() => store.mutate({ userId }, "read", "", 0, "away", stored)).pipe(
      Effect.uninterruptible,
    );
    yield* Effect.forEach(
      [...(watchers.get(userId) ?? [])],
      (peer) =>
        Effect.promise(() =>
          enqueue(peer, function* () {
            if (!isClosed(peer) && peer.users.has(userId)) yield* snapshot(peer);
          }),
        ),
      { concurrency: "unbounded", discard: true },
    );
  });
  function syncPreferences(userId: string) {
    return Effect.runPromise(
      refreshPreferences(userId).pipe(Effect.forkIn(sharedReads), Effect.flatMap(Fiber.join)),
    );
  }
  return {
    async open(
      id: string,
      identity: RealtimeReceiver,
      send: (event: RealtimeEvent) => void,
      fail: () => void,
    ) {
      const peer: Peer = {
        id,
        person: {
          userId: identity.userId,
          organizationId: identity.organizationId,
        },
        send,
        fail,
        activity: "away",
        requested: [],
        states: new Map<string, PresenceStatus>(),
        users: new Set(),
        people: [],
        peopleReadAt: 0,
        sequence: 0,
        renewedAt: 0,
        watchCheckedAt: clock.currentTimeMillisUnsafe(),
        watchPending: false,
        worker: createPeerWorker(
          fail,
          Effect.suspend(() => release(peer)),
        ),
        retained: false,
        closed: false,
        window: clock.currentTimeMillisUnsafe(),
        messages: 0,
      };
      peers.set(id, peer);
      add(owners, peer.person.userId, peer);
      await enqueue(peer, function* () {
        if (interests) {
          peer.retained = true;
          yield* dependency(() => interests.retain(peer.person.userId, "preferences")).pipe(
            Effect.uninterruptible,
          );
        }
        if (!peer.closed) yield* lease(peer, "open");
        const cached = availability.get(peer.person.userId);
        if (cached) peer.preferenceSignature ??= preferenceSignature(peer, cached);
      });
    },
    close(id: string) {
      const peer = peers.get(id);
      if (!peer) return;
      peer.closed = true;
      peers.delete(id);
      remove(owners, peer.person.userId, peer);
      for (const userId of peer.users) remove(watchers, userId, peer);
      return peer.worker.close();
    },
    pong(id: string) {
      const peer = peers.get(id);
      if (!peer) return;
      const now = clock.currentTimeMillisUnsafe();
      if (peer.requested.length && now - peer.watchCheckedAt >= presenceDeadlineMs) {
        peer.fail();
        return;
      }
      const renew = now - peer.renewedAt >= 30_000;
      const watch =
        peer.requested.length > 0 &&
        now - peer.watchCheckedAt >= presenceCheckMs &&
        !peer.watchPending;
      const cached = availability.get(peer.person.userId);
      const refresh = !cached || now - cached.checkedAt >= presenceCheckMs;
      if (!renew && !watch && !refresh) return;
      if (renew) peer.renewedAt = now;
      if (watch) peer.watchPending = true;
      return enqueue(peer, function* () {
        try {
          if (isClosed(peer)) return;
          if (renew) yield* lease(peer, "renew");
          else if (refresh) {
            const stored = yield* preferences(peer.person.userId);
            yield* dependency(() => store.mutate(peer.person, "read", "", 0, "away", stored));
          }
          if (watch) yield* snapshot(peer);
        } finally {
          if (watch) peer.watchPending = false;
        }
      });
    },
    message(id: string, message: PresenceClientMessage) {
      const peer = peers.get(id);
      if (!peer || peer.closed) return;
      const now = clock.currentTimeMillisUnsafe();
      if (now - peer.window >= 10_000) {
        peer.window = now;
        peer.messages = 0;
      }
      if (++peer.messages > 30) {
        peer.fail();
        return;
      }
      return enqueue(peer, function* () {
        if (peer.closed) return;
        if (message.type === "presence.activity") {
          if (message.activity === peer.activity) return;
          peer.activity = message.activity;
          yield* lease(peer, "renew");
        } else {
          if (!peer.person.organizationId) {
            peer.fail();
            return;
          }
          const ids = [...new Set(message.actorIds)].sort();
          peer.requested = ids;
          for (const id of peer.states.keys()) if (!ids.includes(id)) peer.states.delete(id);
          if (message.refresh) yield* snapshot(peer, true);
          else
            yield* snapshot(
              peer,
              false,
              undefined,
              new Set(ids.filter((id) => !peer.states.has(id))),
            );
        }
      });
    },
    async receive(publication: PresencePublication) {
      if (publication.type === "preferences") {
        const cached = availability.get(publication.userId);
        if (cached && awayExpired(cached)) return notifyOwners(publication.userId, cached);
        return syncPreferences(publication.userId);
      }
      const interested = new Set(watchers.get(publication.userId));
      await Promise.all(
        [...interested].map((peer) =>
          enqueue(peer, function* () {
            if (peer.closed || !peer.person.organizationId) return;
            if (!peer.users.has(publication.userId)) return;
            const people = peer.people.filter((person) => person.userId === publication.userId);
            if (
              clock.currentTimeMillisUnsafe() - peer.watchCheckedAt >= presenceCheckMs ||
              !people.length
            ) {
              yield* snapshot(peer, false, publication.userId);
              return;
            }
            const updates: [string, PresenceStatus][] = [];
            for (const person of people) {
              const status = statusFor(person, peer.person.organizationId, publication.state);
              if (differs(peer.states.get(person.actorId), status))
                updates.push([person.actorId, status]);
              peer.states.set(person.actorId, status);
            }
            if (updates.length) peer.send(presenceEvent(peer.person.organizationId, updates));
          }),
        ),
      );
    },
    async reauthorize(changes?: RealtimeHintTarget[]) {
      await Promise.all(
        [...peers.values()].map((peer) =>
          enqueue(peer, function* () {
            if (peer.closed || !peer.requested.length) return;
            const affected =
              !changes ||
              changes.some(({ audience }) => {
                if (peer.requested.length > peer.people.length) return true;
                if (audience[0] === "user")
                  return peer.person.userId === audience[1] || peer.users.has(audience[1]);
                if (audience[0] === "conversation") return true;
                return (
                  peer.person.organizationId === audience[1] ||
                  peer.people.some(
                    (person) =>
                      person.organizationId === audience[1] ||
                      person.organizationId !== peer.person.organizationId,
                  )
                );
              });
            if (affected) yield* snapshot(peer);
          }),
        ),
      );
    },
    preferencesChanged: syncPreferences,
    /**
     * A meeting endpoint of the person started or ended. Reads once whether they are in a call,
     * and only on a node where someone watches them; the others have nobody to tell.
     */
    async callsChanged(userId: string) {
      const interested = [...(watchers.get(userId) ?? [])];
      if (!interested.length) return;
      const readAt = clock.currentTimeMillisUnsafe();
      const inCall = (await usersInCall(db, [userId])).has(userId);
      await Promise.all(
        interested.map((peer) =>
          peer.worker.enqueue(
            Effect.sync(() => {
              const organizationId = peer.person.organizationId;
              if (peer.closed || !organizationId) return;
              if (peer.peopleReadAt < readAt)
                peer.people = peer.people.map((person) =>
                  person.userId === userId ? { ...person, inCall } : person,
                );
              const updates: [string, PresenceStatus][] = [];
              for (const person of peer.people) {
                const previous = peer.states.get(person.actorId);
                if (person.userId !== userId || !previous) continue;
                const status = statusFor(person, organizationId, previous.state);
                if (differs(previous, status)) updates.push([person.actorId, status]);
                peer.states.set(person.actorId, status);
              }
              if (updates.length) peer.send(presenceEvent(organizationId, updates));
            }),
          ),
        ),
      );
    },
  };
}
export type PresenceRealtime = ReturnType<typeof createPresenceRealtime>;
