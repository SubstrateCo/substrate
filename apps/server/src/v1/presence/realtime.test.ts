import type { RealtimeEvent } from "@substrate/contracts/realtime";
import { resolveReceiver } from "@substrate/database/realtime";
import { member, organization } from "@substrate/database/schema";
import { writePresencePreferences } from "@substrate/database/trusted";
import * as presenceQueries from "@substrate/database/trusted";

import { ensureHumanActor } from "../../../../../packages/database/src/core/actors/provisioning/provisioning";
import { createSharingService } from "../../../../../packages/database/src/features/messaging/sharing/service";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { connectOrganizations } from "../../../../../packages/database/src/testing/messaging";
import { recordQueries } from "../../../../../packages/database/src/testing/queries";
import { createPresenceRealtime } from "./realtime";
import { presenceCheckMs } from "./store/lease-script";
import type { PresenceInterests } from "./subscription";
import { presenceFixture } from "./test-support";
import { expect, setSystemTime, spyOn, test } from "bun:test";
import { eq } from "drizzle-orm";
import { Effect, Exit, Scope } from "effect";

const f = setupDatabase();
const fixture = (interests?: PresenceInterests) => presenceFixture(f, interests);

test("the first watch snapshot includes a transition that occurs while its subscription is retained", async () => {
  let transition = () => {};
  const s = await fixture({
    retain: async (_userId, kind) => {
      if (kind === "state") transition();
    },
    release: async () => {},
  });
  transition = () => s.setState("away");
  await s.manager.message("alice", { type: "presence.watch", actorIds: [f.bob] });
  expect(s.events).toEqual([
    { version: 1, type: "presence", organizationId: f.orgA, entries: [[f.bob, "away"]] },
  ]);
});

test("disconnect interrupts a pending watch read and settles the full peer queue", async () => {
  const s = await fixture();
  const started = Promise.withResolvers<void>();
  const blocked = Promise.withResolvers<"active">();
  const operations: string[] = [];
  s.store.mutate = async (_, operation) => {
    operations.push(operation);
    if (operation === "read") {
      started.resolve();
      return blocked.promise;
    }
    return "active";
  };
  const watch = s.manager.message("alice", { type: "presence.watch", actorIds: [f.bob] });
  await started.promise;
  const queued = Array.from({ length: 63 }, () => s.manager.reauthorize());
  expect(s.failures).toBe(0);
  await s.manager.reauthorize();
  expect(s.failures).toBe(1);
  try {
    await Promise.all([watch, ...queued, s.manager.close("alice")]);
    expect(operations).toEqual(["read", "close"]);
  } finally {
    blocked.resolve("active");
  }
  expect(s.events).toEqual([]);
});

test("disconnect finishes an in-flight renewal before releasing the lease", async () => {
  const s = await fixture();
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const completed: string[] = [];
  s.store.mutate = async (_, operation) => {
    if (operation === "renew") {
      started.resolve();
      await release.promise;
    }
    completed.push(operation);
    return "active";
  };
  const renew = s.manager.message("alice", { type: "presence.activity", activity: "active" });
  await started.promise;
  const close = s.manager.close("alice");
  await Bun.sleep(0);
  expect(completed).toEqual([]);
  release.resolve();
  await Promise.all([renew, close]);
  expect(completed).toEqual(["renew", "close"]);
});

test("shutdown drains a shared preference write after its last device disconnects", async () => {
  const s = await fixture();
  const identity = await resolveReceiver(f.db, s.alice);
  if (!identity) throw new Error("Missing receiver");
  const scope = Scope.makeUnsafe();
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let applied = false;
  const manager = createPresenceRealtime(f.db, s.store, undefined, scope);
  await manager.open(
    "device",
    identity,
    () => {},
    () => {},
  );
  s.store.mutate = async (_, operation) => {
    if (operation === "read") {
      started.resolve();
      await release.promise;
      applied = true;
    }
    return "active";
  };
  const refresh = Promise.allSettled([manager.preferencesChanged("alice")]);
  await started.promise;
  await manager.close("device");
  const shutdown = Effect.runPromise(Scope.close(scope, Exit.void)).then(() => applied);
  await Bun.sleep(0);
  release.resolve();
  expect(await shutdown).toBe(true);
  await refresh;
});

test("fresh presence publications use no SQL or store reads per watcher", async () => {
  const s = await fixture();
  const { db, queries } = recordQueries();
  const manager = createPresenceRealtime(db, s.store);
  const identity = await resolveReceiver(f.db, s.alice);
  if (!identity) throw new Error("Missing receiver");
  const events: RealtimeEvent[] = [];
  await manager.open(
    "viewer",
    identity,
    (event) => events.push(event),
    () => {
      throw new Error("Unexpected failure");
    },
  );
  await manager.message("viewer", { type: "presence.watch", actorIds: [f.outsider] });
  queries.length = 0;
  const before = s.mutations;
  s.setState("away");
  await manager.receive({ type: "state", userId: "outsider", state: "away" });
  expect(events.at(-1)).toMatchObject({ entries: [[f.outsider, "away"]] });
  expect({ queries: queries.length, mutations: s.mutations - before }).toEqual({
    queries: 0,
    mutations: 0,
  });
});

test("organization reauthorization skips unrelated peers but clears partner revocations", async () => {
  const s = await fixture();
  const { db, queries } = recordQueries();
  const manager = createPresenceRealtime(db, s.store);
  const viewer = await resolveReceiver(f.db, s.alice);
  const partner = await resolveReceiver(f.db, s.outsider);
  if (!viewer || !partner) throw new Error("Missing receiver");
  const events: RealtimeEvent[] = [];
  const fail = () => {
    throw new Error("Unexpected failure");
  };
  await manager.open("viewer", viewer, (event) => events.push(event), fail);
  await manager.open("partner", partner, () => {}, fail);
  await manager.message("viewer", { type: "presence.watch", actorIds: [f.bob] });
  await manager.message("partner", { type: "presence.watch", actorIds: [f.outsider] });
  queries.length = 0;
  const unscoped = s.mutations;
  await manager.reauthorize();
  expect({ queries: queries.length, mutations: s.mutations - unscoped }).toEqual({
    queries: 4,
    mutations: 2,
  });
  queries.length = 0;
  const before = s.mutations;
  await manager.reauthorize([{ audience: ["organization", "unrelated"], domain: "access" }]);
  expect({ queries: queries.length, mutations: s.mutations - before }).toEqual({
    queries: 0,
    mutations: 0,
  });
  await manager.message("viewer", { type: "presence.watch", actorIds: [f.outsider] });
  await s.sharing.remove(s.channel.id, f.outsider);
  await manager.reauthorize([{ audience: ["organization", f.orgB], domain: "access" }]);
  expect(events.at(-1)).toMatchObject({ entries: [[f.outsider, "offline"]] });
});

test("revoking a channel hosted by a third organization clears its partner presence", async () => {
  const s = await fixture();
  const viewer = { userId: "bob", organizationId: f.orgA };
  await s.sharing.remove(s.channel.id, f.outsider);
  expect(await presenceQueries.authorizedPresencePeople(f.db, viewer, [f.outsider])).toEqual([]);
  const hostOrganization = "third-host";
  await f.db.insert(organization).values({
    id: hostOrganization,
    name: "Third host",
    slug: "third-host",
  });
  await f.db.insert(member).values({
    id: "alice-third",
    userId: "alice",
    organizationId: hostOrganization,
    role: "owner",
  });
  await ensureHumanActor(f.db, { userId: "alice", organizationId: hostOrganization });
  const host = f.messaging("alice", hostOrganization);
  const sharing = createSharingService(f.db, {
    userId: "alice",
    organizationId: hostOrganization,
  });
  const channel = await host.createConversation({ kind: "channel", name: "Shared", private: true });
  for (const organizationId of [f.orgA, f.orgB]) {
    await connectOrganizations(f.db, hostOrganization, organizationId);
    await sharing.shareWithOrganization(channel.id, organizationId);
  }
  await host.addMembers(channel.id, ["bob@example.com", "outside@example.com"]);
  const bob = await resolveReceiver(f.db, { userId: "bob", organizationId: f.orgA });
  if (!bob) throw new Error("Missing receiver");
  const events: RealtimeEvent[] = [];
  await s.manager.open(
    "bob",
    bob,
    (event) => events.push(event),
    () => {
      throw new Error("Unexpected failure");
    },
  );
  await s.manager.message("bob", { type: "presence.watch", actorIds: [f.outsider] });
  expect(events.at(-1)).toMatchObject({ entries: [[f.outsider, "active"]] });
  await sharing.remove(channel.id, f.outsider);
  expect(await presenceQueries.authorizedPresencePeople(f.db, viewer, [f.outsider])).toEqual([]);
  await s.manager.reauthorize([{ audience: ["organization", hostOrganization], domain: "access" }]);
  expect(events.at(-1)).toMatchObject({ entries: [[f.outsider, "offline"]] });
});

test("user reauthorization skips unrelated owners and revokes the changed watched user", async () => {
  const s = await fixture();
  const { db, queries } = recordQueries();
  const manager = createPresenceRealtime(db, s.store);
  const identity = await resolveReceiver(f.db, s.alice);
  if (!identity) throw new Error("Missing receiver");
  const events: RealtimeEvent[] = [];
  await manager.open(
    "viewer",
    identity,
    (event) => events.push(event),
    () => {
      throw new Error("Unexpected failure");
    },
  );
  await manager.message("viewer", { type: "presence.watch", actorIds: [f.outsider] });
  queries.length = 0;
  const before = s.mutations;
  await manager.reauthorize([{ audience: ["user", "bob"], domain: "session" }]);
  expect({ queries: queries.length, mutations: s.mutations - before }).toEqual({
    queries: 0,
    mutations: 0,
  });
  await f.db.delete(member).where(eq(member.id, "outsider-b"));
  await manager.reauthorize([{ audience: ["user", "outsider"], domain: "organization" }]);
  expect(events.at(-1)).toMatchObject({ entries: [[f.outsider, "offline"]] });
});

test("a stale publication refreshes all watched privacy at the five-minute boundary, not before", async () => {
  const s = await fixture();
  const { db, queries } = recordQueries();
  const manager = createPresenceRealtime(db, s.store);
  const identity = await resolveReceiver(f.db, s.alice);
  if (!identity) throw new Error("Missing receiver");
  const events: RealtimeEvent[] = [];
  await manager.open(
    "viewer",
    identity,
    (event) => events.push(event),
    () => {
      throw new Error("Unexpected failure");
    },
  );
  await manager.message("viewer", { type: "presence.watch", actorIds: [f.outsider, f.bob] });
  await writePresencePreferences(f.db, s.outsider, { partnerSharing: false });
  queries.length = 0;
  const before = s.mutations;
  const now = Date.now();
  try {
    setSystemTime(new Date(now + 60_000));
    await manager.receive({ type: "state", userId: "bob", state: "active" });
    expect(queries).toHaveLength(0);
    setSystemTime(new Date(now + presenceCheckMs));
    await manager.receive({ type: "state", userId: "bob", state: "active" });
    expect(events.at(-1)).toMatchObject({ entries: [[f.outsider, "offline"]] });
    expect({ queries: queries.length, mutations: s.mutations - before }).toEqual({
      queries: 2,
      mutations: 2,
    });
  } finally {
    setSystemTime();
  }
});

test("fresh publications respect cached workspace privacy for every actor alias", async () => {
  const s = await fixture();
  await f.db
    .insert(member)
    .values({ id: "outsider-a", userId: "outsider", organizationId: f.orgA });
  const alias = await ensureHumanActor(f.db, { userId: "outsider", organizationId: f.orgA });
  await writePresencePreferences(f.db, s.outsider, { partnerSharing: false });
  const { db, queries } = recordQueries();
  const manager = createPresenceRealtime(db, s.store);
  const identity = await resolveReceiver(f.db, s.alice);
  if (!identity) throw new Error("Missing receiver");
  const events: RealtimeEvent[] = [];
  await manager.open(
    "viewer",
    identity,
    (event) => events.push(event),
    () => {
      throw new Error("Unexpected failure");
    },
  );
  await manager.message("viewer", {
    type: "presence.watch",
    actorIds: [f.outsider, alias.entityId],
  });
  queries.length = 0;
  const before = s.mutations;
  await manager.receive({ type: "state", userId: "outsider", state: "away" });
  expect(events.at(-1)).toMatchObject({ entries: [[alias.entityId, "away"]] });
  expect({ queries: queries.length, mutations: s.mutations - before }).toEqual({
    queries: 0,
    mutations: 0,
  });
  await writePresencePreferences(f.db, s.outsider, { partnerSharing: true });
  s.setState("away");
  await manager.preferencesChanged("outsider");
  expect(events.at(-1)).toMatchObject({ entries: [[f.outsider, "away"]] });
});

test("user changes recheck unresolved requested actors when membership is restored", async () => {
  const s = await fixture();
  await f.db.delete(member).where(eq(member.id, "outsider-b"));
  await s.manager.message("alice", { type: "presence.watch", actorIds: [f.outsider] });
  expect(s.events).toEqual([]);
  await f.db
    .insert(member)
    .values({ id: "outsider-b", userId: "outsider", organizationId: f.orgB });
  await s.manager.reauthorize([{ audience: ["user", "outsider"], domain: "organization" }]);
  expect(s.events).toEqual([]);
  await s.manager.message("alice", { type: "presence.watch", actorIds: [f.bob] });
  await f.db.delete(member).where(eq(member.id, "bob-a"));
  await s.manager.reauthorize([{ audience: ["user", "bob"], domain: "organization" }]);
  expect(s.events.at(-1)).toMatchObject({ entries: [[f.bob, "offline"]] });
  await f.db.insert(member).values({ id: "bob-a", userId: "bob", organizationId: f.orgA });
  await s.manager.reauthorize([{ audience: ["user", "bob"], domain: "organization" }]);
  expect(s.events.at(-1)).toMatchObject({ entries: [[f.bob, "active"]] });
});

test("user-scoped revocation rechecks the presence owner's workspace access", async () => {
  const s = await fixture();
  await s.manager.message("alice", { type: "presence.watch", actorIds: [f.bob] });
  await f.db.delete(member).where(eq(member.id, "alice-a"));
  await s.manager.reauthorize([{ audience: ["user", "alice"], domain: "session" }]);
  expect(s.failures).toBe(1);
});

test("presence watches send only the states the client lacks, all of them on refresh, and only for named actors", async () => {
  const s = await fixture();
  const unknown = crypto.randomUUID();
  await s.manager.message("alice", { type: "presence.watch", actorIds: [f.outsider, unknown] });
  expect(s.events).toEqual([
    {
      version: 1,
      type: "presence",
      organizationId: f.orgA,
      entries: [[f.outsider, "active"]],
    },
  ]);
  await s.manager.message("alice", { type: "presence.watch", actorIds: [unknown, f.outsider] });
  expect(s.events).toHaveLength(1);
  await s.manager.message("alice", {
    type: "presence.watch",
    actorIds: [unknown, f.outsider],
    refresh: true,
  });
  expect(s.events).toHaveLength(2);
  expect(s.events.at(-1)).toEqual(s.events[0]);
  await s.manager.receive({
    type: "state",
    userId: "outsider",
    state: "active",
  });
  expect(s.events).toHaveLength(2);
  s.setState("away");
  await s.manager.receive({
    type: "state",
    userId: "outsider",
    state: "away",
  });
  expect(s.events.at(-1)).toMatchObject({ entries: [[f.outsider, "away"]] });
  const count = s.events.length;
  await s.manager.message("alice", { type: "presence.watch", actorIds: [] });
  expect(s.events).toHaveLength(count);
  await s.manager.receive({
    type: "state",
    userId: "outsider",
    state: "active",
  });
  expect(s.events).toHaveLength(count);
});

test("a call reaches watchers even when the state stays the same, and a person hidden from them shows in none", async () => {
  const s = await fixture();
  const channel = await f.messaging("alice").createConversation({
    kind: "channel",
    name: "Calls",
    private: true,
    emails: ["bob@example.com"],
  });
  const bob = await f.forSession("bob");
  const joined = (await bob.meetings.join(channel.id)).result;
  await s.manager.message("alice", { type: "presence.watch", actorIds: [f.outsider, f.bob] });
  const watched = s.events.at(-1);
  if (watched?.type !== "presence") throw new Error("Expected a presence event");
  expect(watched.calls).toEqual([f.bob]);
  await bob.meetings.leave({
    organizationId: f.orgA,
    conversationId: channel.id,
    callId: joined.snapshot.call!.id,
    participantId: joined.participantId,
  });
  await s.manager.callsChanged("bob");
  expect(s.events.at(-1)).toEqual({
    version: 1,
    type: "presence",
    organizationId: f.orgA,
    entries: [[f.bob, "active"]],
  });
  const count = s.events.length;
  await s.manager.callsChanged("bob");
  expect(s.events).toHaveLength(count);
  await writePresencePreferences(
    f.db,
    { userId: "bob", organizationId: f.orgA },
    { sharing: false },
  );
  await s.manager.receive({ type: "preferences", userId: "bob", organizationId: f.orgA });
  expect(s.events.at(-1)).toMatchObject({ entries: [[f.bob, "offline"]] });
  const hidden = s.events.length;
  await bob.meetings.join(channel.id);
  await s.manager.callsChanged("bob");
  expect(s.events).toHaveLength(hidden);
});

test("a call change reads nothing on a node where nobody watches the person", async () => {
  const s = await fixture();
  const { db, queries } = recordQueries();
  const manager = createPresenceRealtime(db, s.store);
  await manager.callsChanged("bob");
  expect(queries).toHaveLength(0);
});

test("a late call-status read cannot restore a call that a newer watch snapshot saw end", async () => {
  const s = await fixture();
  const channel = await f.messaging("alice").createConversation({
    kind: "channel",
    name: "Calls",
    private: true,
    emails: ["bob@example.com"],
  });
  const bob = await f.forSession("bob");
  const joined = (await bob.meetings.join(channel.id)).result;
  await s.manager.message("alice", { type: "presence.watch", actorIds: [f.bob] });
  const old = Promise.withResolvers<Set<string>>();
  const read = spyOn(presenceQueries, "usersInCall").mockImplementation(() => old.promise);
  const now = Date.now();
  let pending: Promise<void> | undefined;
  try {
    pending = s.manager.callsChanged("bob");
    await bob.meetings.leave({
      organizationId: f.orgA,
      conversationId: channel.id,
      callId: joined.snapshot.call!.id,
      participantId: joined.participantId,
    });
    setSystemTime(new Date(now + 1_000));
    await s.manager.message("alice", {
      type: "presence.watch",
      actorIds: [f.bob],
      refresh: true,
    });
    expect(s.events.at(-1)).toEqual({
      version: 1,
      type: "presence",
      organizationId: f.orgA,
      entries: [[f.bob, "active"]],
    });
    const count = s.events.length;
    old.resolve(new Set(["bob"]));
    await pending;
    expect(s.events).toHaveLength(count);
  } finally {
    old.resolve(new Set(["bob"]));
    await pending;
    read.mockRestore();
    setSystemTime();
  }
});

test("presence revocation clears cached partner state without requiring an actor transition", async () => {
  const s = await fixture();
  await s.manager.message("alice", { type: "presence.watch", actorIds: [f.outsider] });
  await s.sharing.remove(s.channel.id, f.outsider);
  await s.manager.reauthorize();
  expect(s.events.at(-1)).toMatchObject({ entries: [[f.outsider, "offline"]] });
  const count = s.events.length;
  await s.manager.receive({
    type: "state",
    userId: "outsider",
    state: "active",
  });
  expect(s.events).toHaveLength(count);
});

test("presence partnerSharing false reveals neither active nor away and preference hints are owner-only", async () => {
  const s = await fixture();
  await writePresencePreferences(f.db, s.outsider, { partnerSharing: false });
  await s.manager.message("alice", { type: "presence.watch", actorIds: [f.outsider] });
  expect(s.events.at(-1)).toMatchObject({ entries: [[f.outsider, "offline"]] });
  const count = s.events.length;
  await s.manager.receive({ type: "preferences", userId: "outsider", organizationId: f.orgB });
  expect(s.events).toHaveLength(count);
  await writePresencePreferences(f.db, s.alice, { mode: "away" });
  await s.manager.receive({ type: "preferences", userId: "alice", organizationId: f.orgA });
  expect(s.events.at(-1)).toMatchObject({ type: "change", domain: "presence-preferences" });
  await s.manager.receive({ type: "preferences", userId: "alice", organizationId: f.orgB });
  expect(s.events).toHaveLength(count + 1);
});

test("presence delivered mode and visibility changes send exactly one owner preference hint", async () => {
  const s = await fixture();
  await writePresencePreferences(f.db, s.alice, { mode: "away", sharing: false });
  await s.manager.preferencesChanged("alice");
  expect(s.events).toEqual([
    {
      version: 1,
      type: "change",
      id: expect.any(String),
      organizationId: f.orgA,
      domain: "presence-preferences",
    },
  ]);
  await s.manager.preferencesChanged("alice");
  expect(s.events).toHaveLength(1);
  await writePresencePreferences(f.db, s.alice, { partnerSharing: false });
  await s.manager.preferencesChanged("alice");
  expect(s.events).toHaveLength(2);
  expect(s.events.at(-1)).toMatchObject({ type: "change", domain: "presence-preferences" });
});

test("presence private expiry sends one owner hint and an unchanged freshness refresh sends no duplicate", async () => {
  const s = await fixture();
  const bob = await resolveReceiver(f.db, { userId: "bob", organizationId: f.orgA });
  if (!bob) throw new Error("Missing other user");
  const otherEvents: RealtimeEvent[] = [];
  await s.manager.open(
    "bob",
    bob,
    (event) => otherEvents.push(event),
    () => {
      throw new Error("Unexpected failure");
    },
  );
  const now = Date.now();
  await writePresencePreferences(f.db, s.alice, {
    mode: "away",
    expiresAt: new Date(now + 60_000).toISOString(),
  });
  await s.manager.preferencesChanged("alice");
  expect(s.events).toHaveLength(1);
  try {
    setSystemTime(new Date(now + 61_000));
    await s.manager.receive({ type: "preferences", userId: "alice", organizationId: null });
    expect(s.events).toHaveLength(2);
    expect(s.events.at(-1)).toMatchObject({ type: "change", domain: "presence-preferences" });
    setSystemTime(new Date(now + 122_000));
    await s.manager.pong("alice");
    await s.manager.receive({ type: "preferences", userId: "alice", organizationId: null });
    expect(s.events).toHaveLength(2);
    expect(otherEvents).toEqual([]);
  } finally {
    setSystemTime();
  }
});

test("presence state is unknown after dependency failure, never manufactured as offline", async () => {
  const s = await fixture();
  s.store.mutate = async () => {
    throw new Error("Unavailable");
  };
  await s.manager.message("alice", { type: "presence.watch", actorIds: [f.bob] });
  expect(s.failures).toBe(1);
  expect(s.events).toEqual([]);
});

test("presence excessive transition messages are rate limited without growing persistence work", async () => {
  const s = await fixture();
  for (let i = 0; i < 31; i++)
    await s.manager.message("alice", { type: "presence.activity", activity: "away" });
  expect(s.failures).toBe(1);
  expect(s.mutations).toBe(1);
});

test("a watch snapshot sends the store reads of all watched people together", async () => {
  const s = await fixture();
  const mutate = s.store.mutate;
  let active = 0;
  let most = 0;
  s.store.mutate = async (...args) => {
    active++;
    most = Math.max(most, active);
    await Promise.resolve();
    active--;
    return mutate(...args);
  };
  await s.manager.message("alice", { type: "presence.watch", actorIds: [f.bob, f.outsider] });
  expect(most).toBe(2);
  expect(s.events.at(-1)).toMatchObject({
    type: "presence",
    entries: expect.arrayContaining([
      [f.bob, "active"],
      [f.outsider, "active"],
    ]),
  });
});

test("an away status that runs out notifies its owner from the cached expiry without a read", async () => {
  const s = await fixture();
  const { db, queries } = recordQueries();
  const manager = createPresenceRealtime(db, s.store);
  const identity = await resolveReceiver(f.db, s.alice);
  if (!identity) throw new Error("Missing receiver");
  const events: RealtimeEvent[] = [];
  await manager.open(
    "owner",
    identity,
    (event) => events.push(event),
    () => {
      throw new Error("Unexpected failure");
    },
  );
  const now = Date.now();
  await writePresencePreferences(f.db, s.alice, {
    mode: "away",
    expiresAt: new Date(now + 60_000).toISOString(),
  });
  await manager.preferencesChanged("alice");
  queries.length = 0;
  try {
    setSystemTime(new Date(now + 61_000));
    await manager.receive({ type: "preferences", userId: "alice", organizationId: null });
    expect(events.at(-1)).toMatchObject({ type: "change", domain: "presence-preferences" });
    expect(queries).toEqual([]);
  } finally {
    setSystemTime();
  }
});
