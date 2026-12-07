import {
  type PresenceClientMessage,
  type PresenceActivity,
  type PresenceEvent,
  type PresenceState,
} from "@substrate/contracts/presence";
import type { RealtimeEvent, RealtimeHint } from "@substrate/contracts/realtime";
import type { RealtimeReceiver } from "@substrate/database/realtime";
import {
  authorizedPresencePeople,
  readPresenceAvailability,
  usersInCall,
  type Database,
} from "@substrate/database/trusted";

import { presenceCheckMs, presenceDeadlineMs } from "./store/lease-script";
import type { PresencePublication, PresenceStore } from "./store/store";
import type { PresenceInterests } from "./subscription";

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
  pending: Promise<void>;
  closed: boolean;
  window: number;
  messages: number;
  queued: number;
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

function readWithinFreshness<T>(read: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<T>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("Presence preference read timed out")), 10_000);
    timer.unref();
  });
  return Promise.race([read, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Whether a change can alter who sees whose presence: workspace membership and sessions
 * (`organization`, `session`), and access changes sent to a person, a conversation or a whole
 * workspace (membership, conversation participants, connections and shared channels). Access to
 * one record (`entity` and `actor` audiences: grants, moves, deletions) never changes presence.
 */
export function changesPresenceVisibility(change: Pick<RealtimeHint, "audience" | "domain">) {
  if (change.domain === "organization" || change.domain === "session") return true;
  return (
    change.domain === "access" && change.audience[0] !== "entity" && change.audience[0] !== "actor"
  );
}

export function createPresenceRealtime(
  db: Database,
  store: PresenceStore,
  interests?: PresenceInterests,
) {
  const peers = new Map<string, Peer>();
  const watchers = new Map<string, Set<Peer>>();
  const owners = new Map<string, Set<Peer>>();
  type Availability = Awaited<ReturnType<typeof readPresenceAvailability>>;
  const availability = new Map<string, Availability>();
  const checkedOrganizations = new Map<string, Set<string>>();
  const refreshing = new Map<string, Promise<Availability>>();
  const awayExpired = (stored: Availability) =>
    stored.preferences.mode === "away" &&
    stored.preferences.expiresAt !== null &&
    Date.parse(stored.preferences.expiresAt) <= Date.now();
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
  async function preferences(userId: string, force = false): Promise<Availability> {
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
      Date.now() - cached.checkedAt < presenceCheckMs &&
      organizationIds.every((id) => checkedOrganizations.get(userId)?.has(id));
    if (!force && fresh) return cached;
    let pending = refreshing.get(userId);
    if (force && pending) {
      await pending;
      pending = refreshing.get(userId);
    }
    if (!pending) {
      pending = readWithinFreshness(readPresenceAvailability(db, userId, organizationIds))
        .then((stored) => {
          if (owners.has(userId) || watchers.has(userId)) {
            availability.set(userId, stored);
            checkedOrganizations.set(userId, new Set(organizationIds));
          }
          notifyOwners(userId, stored);
          return stored;
        })
        .finally(() => {
          refreshing.delete(userId);
        });
      refreshing.set(userId, pending);
    }
    const stored = await pending;
    if (
      organizationIds.some((id) => !checkedOrganizations.get(userId)?.has(id)) &&
      owners.has(userId)
    )
      return preferences(userId);
    return stored;
  }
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
  function enqueue(peer: Peer, run: () => Promise<void>, closing = false) {
    if (!closing && peer.queued >= 64) {
      if (!peer.closed) peer.fail();
      return Promise.resolve();
    }
    peer.queued++;
    const pending = peer.pending.then(run);
    peer.pending = pending
      .catch(() => {
        peer.fail();
      })
      .finally(() => {
        peer.queued--;
      });
    return peer.pending;
  }
  async function lease(peer: Peer, operation: "open" | "renew" | "close") {
    const previous = availability.get(peer.person.userId);
    const stored = operation === "close" ? undefined : await preferences(peer.person.userId);
    await store.mutate(
      peer.person,
      operation,
      peer.id,
      ++peer.sequence,
      peer.activity,
      operation === "open" || stored !== previous ? stored : undefined,
    );
    peer.renewedAt = Date.now();
  }
  /**
   * Sends the peer the states it lacks. `force` resends every watched person; `userId` limits the
   * reads to that person and `added` to newly watched actors, unless a full recheck is due.
   */
  async function snapshot(peer: Peer, force = false, userId?: string, added?: ReadonlySet<string>) {
    if (!peer.person.organizationId) return;
    const checkedAt = Date.now();
    const due = checkedAt - peer.watchCheckedAt >= presenceCheckMs;
    const full = force || due || (!userId && !added);
    const people = await readWithinFreshness(
      authorizedPresencePeople(
        db,
        {
          userId: peer.person.userId,
          organizationId: peer.person.organizationId,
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
    // Subscribe before reading a snapshot. A concurrent transition is then either read or queued.
    for (const userId of users)
      if (!peer.users.has(userId)) {
        peer.users.add(userId);
        add(watchers, userId, peer);
        await interests?.retain(userId, "state");
        if (isClosed(peer)) return;
      }
    for (const userId of peer.users)
      if (!users.has(userId)) {
        peer.users.delete(userId);
        remove(watchers, userId, peer);
        await interests?.release(userId, "state");
      }
    const updates: [string, PresenceStatus][] = [];
    // A revoked person is cleared even if they have not sent a presence transition.
    for (const id of peer.states.keys())
      if (!authorized.has(id)) {
        updates.push([id, hidden]);
        peer.states.delete(id);
      }
    const shown = people.filter(
      (person) => full || (userId ? person.userId === userId : !!added?.has(person.actorId)),
    );
    // One read per watched person, sent together: the store client pipelines them.
    const reads = new Map<string, Promise<PresenceState>>();
    for (const person of shown)
      if (!reads.has(person.userId))
        reads.set(person.userId, store.mutate(person, "read", "", 0, "away", person));
    const globalStates = new Map<string, PresenceState>();
    await Promise.all([...reads].map(async ([id, read]) => globalStates.set(id, await read)));
    for (const person of shown) {
      const status = statusFor(
        person,
        peer.person.organizationId,
        globalStates.get(person.userId)!,
      );
      if (force || differs(peer.states.get(person.actorId), status))
        updates.push([person.actorId, status]);
      peer.states.set(person.actorId, status);
    }
    if (isClosed(peer)) return;
    if (force || updates.length) peer.send(presenceEvent(peer.person.organizationId, updates));
  }
  async function syncPreferences(userId: string) {
    if (!watchers.has(userId) && !owners.has(userId)) return;
    const stored = await preferences(userId, true);
    await store.mutate({ userId }, "read", "", 0, "away", stored);
    await Promise.all(
      [...(watchers.get(userId) ?? [])].map((peer) =>
        enqueue(peer, async () => {
          if (!isClosed(peer) && peer.users.has(userId)) await snapshot(peer);
        }),
      ),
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
        watchCheckedAt: Date.now(),
        watchPending: false,
        pending: Promise.resolve(),
        closed: false,
        window: Date.now(),
        messages: 0,
        queued: 0,
      };
      peers.set(id, peer);
      add(owners, peer.person.userId, peer);
      await enqueue(peer, async () => {
        await interests?.retain(peer.person.userId, "preferences");
        if (!peer.closed) await lease(peer, "open");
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
      return enqueue(
        peer,
        async () => {
          await Promise.allSettled([
            interests?.release(peer.person.userId, "preferences"),
            ...[...peer.users].map((userId) => interests?.release(userId, "state")),
          ]);
          peer.users.clear();
          await lease(peer, "close");
        },
        true,
      );
    },
    pong(id: string) {
      const peer = peers.get(id);
      if (!peer) return;
      const now = Date.now();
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
      // Reserve the renewal before queueing so fast pongs cannot create duplicate work.
      if (renew) peer.renewedAt = now;
      if (watch) peer.watchPending = true;
      return enqueue(peer, async () => {
        try {
          if (isClosed(peer)) return;
          if (renew) await lease(peer, "renew");
          else if (refresh) {
            const stored = await preferences(peer.person.userId);
            await store.mutate(peer.person, "read", "", 0, "away", stored);
          }
          if (watch) await snapshot(peer);
        } finally {
          if (watch) peer.watchPending = false;
        }
      });
    },
    message(id: string, message: PresenceClientMessage) {
      const peer = peers.get(id);
      if (!peer || peer.closed) return;
      if (Date.now() - peer.window >= 10_000) {
        peer.window = Date.now();
        peer.messages = 0;
      }
      if (++peer.messages > 30) {
        peer.fail();
        return;
      }
      return enqueue(peer, async () => {
        if (peer.closed) return;
        if (message.type === "presence.activity") {
          if (message.activity === peer.activity) return;
          peer.activity = message.activity;
          await lease(peer, "renew");
        } else {
          if (!peer.person.organizationId) {
            peer.fail();
            return;
          }
          const ids = [...new Set(message.actorIds)].sort();
          peer.requested = ids;
          // Dropped watches no longer need cache invalidation events.
          for (const id of peer.states.keys()) if (!ids.includes(id)) peer.states.delete(id);
          // The client keeps the states of people it still watches; it asks for all on `refresh`.
          if (message.refresh) await snapshot(peer, true);
          else
            await snapshot(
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
        // The store announces an away status that ran out. When the cached expiry explains it, the
        // owners need no read; watchers already received the new state from the store.
        const cached = availability.get(publication.userId);
        if (cached && awayExpired(cached)) return notifyOwners(publication.userId, cached);
        return syncPreferences(publication.userId);
      }
      const interested = new Set(watchers.get(publication.userId));
      await Promise.all(
        [...interested].map((peer) =>
          enqueue(peer, async () => {
            if (peer.closed || !peer.person.organizationId) return;
            if (!peer.users.has(publication.userId)) return;
            const people = peer.people.filter((person) => person.userId === publication.userId);
            if (Date.now() - peer.watchCheckedAt >= presenceCheckMs || !people.length) {
              await snapshot(peer, false, publication.userId);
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
    async reauthorize(changes?: Pick<RealtimeHint, "audience" | "domain">[]) {
      await Promise.all(
        [...peers.values()].map((peer) =>
          enqueue(peer, async () => {
            if (peer.closed || !peer.requested.length) return;
            const affected =
              !changes ||
              changes.some(({ audience }) => {
                // Unknown requested actors may become visible after an access or membership change.
                if (peer.requested.length > peer.people.length) return true;
                if (audience[0] === "user")
                  return peer.person.userId === audience[1] || peer.users.has(audience[1]);
                if (audience[0] === "conversation") return true;
                return (
                  peer.person.organizationId === audience[1] ||
                  peer.people.some(
                    (person) =>
                      person.organizationId === audience[1] ||
                      // A shared channel may be hosted by a third organization, not either person.
                      person.organizationId !== peer.person.organizationId,
                  )
                );
              });
            if (affected) await snapshot(peer);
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
      const readAt = Date.now();
      const inCall = (await usersInCall(db, [userId])).has(userId);
      await Promise.all(
        interested.map((peer) =>
          enqueue(peer, async () => {
            const organizationId = peer.person.organizationId;
            if (peer.closed || !organizationId) return;
            // A watch read that started after this one already knows the newer answer.
            if (peer.peopleReadAt < readAt)
              peer.people = peer.people.map((person) =>
                person.userId === userId ? { ...person, inCall } : person,
              );
            const updates: [string, PresenceStatus][] = [];
            for (const person of peer.people) {
              // A person the client has no state for yet gets the call with their first state.
              const previous = peer.states.get(person.actorId);
              if (person.userId !== userId || !previous) continue;
              const status = statusFor(person, organizationId, previous.state);
              if (differs(previous, status)) updates.push([person.actorId, status]);
              peer.states.set(person.actorId, status);
            }
            if (updates.length) peer.send(presenceEvent(organizationId, updates));
          }),
        ),
      );
    },
  };
}
export type PresenceRealtime = ReturnType<typeof createPresenceRealtime>;
