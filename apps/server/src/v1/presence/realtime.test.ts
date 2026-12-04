import type { RealtimeEvent } from "@substrate/contracts/realtime";
import { realtimeAudience, realtimeDomain, realtimeEvent } from "@substrate/contracts/realtime";
import { resolveReceiver } from "@substrate/database/realtime";
import { member, organization } from "@substrate/database/schema";
import { realtimeOutbox } from "@substrate/database/schema";
import { readPresencePreferences, writePresencePreferences } from "@substrate/database/trusted";
import { claimOutbox, finishOutbox } from "@substrate/database/trusted";

import { ensureHumanActor } from "../../../../../packages/database/src/core/actors/provisioning/provisioning";
import { createMessagingService } from "../../../../../packages/database/src/features/messaging/service";
import { createSharingService } from "../../../../../packages/database/src/features/messaging/sharing/service";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { recordQueries } from "../../../../../packages/database/src/testing/queries";
import { environment } from "../../environment";
import { createRefreshPublisher } from "../realtime/fanout/publisher";
import { createRealtimeSubscription } from "../realtime/fanout/subscription";
import { createRealtimeHub } from "../realtime/hub";
import { dispatchRealtimeChanges } from "../realtime/service";
import { createPresenceRealtime } from "./realtime";
import { createPresenceStore, type PresenceStore } from "./store/store";
import { createPresenceSubscription, type PresenceInterests } from "./subscription";
import { RedisClient } from "bun";
import { expect, setSystemTime, test } from "bun:test";
import { eq } from "drizzle-orm";
import { z } from "zod";

const f = setupDatabase();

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

test("a stale publication refreshes all watched privacy at the sixty-second boundary", async () => {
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
  try {
    setSystemTime(new Date(Date.now() + 60_000));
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
  expect(s.events.at(-1)).toMatchObject({ entries: [] });
  await f.db
    .insert(member)
    .values({ id: "outsider-b", userId: "outsider", organizationId: f.orgB });
  await s.manager.reauthorize([{ audience: ["user", "outsider"], domain: "organization" }]);
  // Rejoining does not restore prior external channel consent.
  expect(s.events.at(-1)).toMatchObject({ entries: [] });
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

async function fixture(interests?: PresenceInterests) {
  await f.verifyEmails();
  const alice = { userId: "alice", organizationId: f.orgA };
  const outsider = { userId: "outsider", organizationId: f.orgB };
  const host = createMessagingService(f.db, alice);
  const sharing = createSharingService(f.db, alice);
  const channel = await host.createConversation({
    kind: "channel",
    name: "Presence",
    private: false,
  });
  const invite = await sharing.invite(channel.id, {
    email: "outside@example.com",
    shareHistory: true,
  });
  await createSharingService(f.db, outsider).accept(invite.id, true);
  let state: "active" | "away" | "offline" = "active";
  let mutations = 0;
  const store: PresenceStore = {
    topic: "test",
    async mutate() {
      mutations++;
      return state;
    },
    sweep: async () => {},
    close() {},
  };
  const manager = createPresenceRealtime(f.db, store, interests);
  const events: RealtimeEvent[] = [];
  let failures = 0;
  const identity = await resolveReceiver(f.db, alice);
  if (!identity) throw new Error("Missing receiver");
  await manager.open(
    "alice",
    identity,
    (event) => events.push(event),
    () => {
      failures++;
    },
  );
  return {
    alice,
    outsider,
    manager,
    events,
    sharing,
    channel,
    store,
    setState(value: typeof state) {
      state = value;
    },
    get failures() {
      return failures;
    },
    get mutations() {
      return mutations;
    },
  };
}

test("presence watches snapshot every explicit replacement, only authorize named actors and suppress unchanged deltas", async () => {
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
  await s.manager.message("alice", { type: "presence.watch", actorIds: [] });
  expect(s.events.at(-1)).toMatchObject({ entries: [] });
  const count = s.events.length;
  await s.manager.receive({
    type: "state",
    userId: "outsider",
    state: "active",
  });
  expect(s.events).toHaveLength(count);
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

test("presence active only in a private third workspace reaches the authorized partner actor without source information", async () => {
  const s = await fixture();
  const organizationId = "private-third-workspace";
  await f.db
    .insert(organization)
    .values({ id: organizationId, name: "Secret source", slug: "secret-source" });
  await f.db.insert(member).values({ id: "outsider-c", userId: "outsider", organizationId });
  const sourceActor = await ensureHumanActor(f.db, { userId: "outsider", organizationId });
  await writePresencePreferences(f.db, { userId: "outsider", organizationId }, { sharing: false });
  const topic = `${environment.realtimeChannel}:presence-global-test:${crypto.randomUUID()}`;
  const store = createPresenceStore({ topic });
  const client = new RedisClient(environment.valkeyURL);
  await client.connect();
  const manager = createPresenceRealtime(f.db, store);
  const events: RealtimeEvent[] = [];
  const alice = await resolveReceiver(f.db, s.alice);
  const source = await resolveReceiver(f.db, { userId: "outsider", organizationId });
  if (!alice || !source) throw new Error("Missing receiver");
  const fail = () => {
    throw new Error("Unexpected presence failure");
  };
  try {
    await manager.open("viewer", alice, (event) => events.push(event), fail);
    await manager.open("source", source, () => {}, fail);
    await manager.message("source", { type: "presence.activity", activity: "active" });
    await manager.message("viewer", {
      type: "presence.watch",
      actorIds: [f.outsider, sourceActor.entityId],
    });
    expect(events).toEqual([
      {
        version: 1,
        type: "presence",
        organizationId: f.orgA,
        entries: [[f.outsider, "active"]],
      },
    ]);
    const serialized = JSON.stringify(events);
    expect(serialized).not.toContain(organizationId);
    expect(serialized).not.toContain("Secret source");
    expect(serialized).not.toContain('"userId"');
    await writePresencePreferences(f.db, s.outsider, { partnerSharing: false });
    await manager.preferencesChanged("outsider");
    await manager.receive({ type: "preferences", userId: "outsider", organizationId: f.orgB });
    expect(events.at(-1)).toMatchObject({ entries: [[f.outsider, "offline"]] });
    await writePresencePreferences(f.db, s.outsider, { partnerSharing: true });
    await manager.receive({ type: "preferences", userId: "outsider", organizationId: f.orgB });
    expect(events.at(-1)).toMatchObject({ entries: [[f.outsider, "active"]] });
    await writePresencePreferences(
      f.db,
      { userId: "outsider", organizationId },
      { mode: "offline" },
    );
    await manager.preferencesChanged("outsider");
    await manager.receive({ type: "preferences", userId: "outsider", organizationId: null });
    expect(events.at(-1)).toMatchObject({ entries: [[f.outsider, "offline"]] });
    expect((await readPresencePreferences(f.db, s.outsider)).preferences.mode).toBe("offline");
  } finally {
    await manager.close("viewer");
    await manager.close("source");
    const keys = await client.send("KEYS", [`${topic}:*`]);
    if (Array.isArray(keys) && keys.length) await client.send("DEL", keys.map(String));
    store.close();
    client.close();
  }
});

test("presence account-only opted-in sockets participate and global preference hints refresh owner workspaces only", async () => {
  const s = await fixture();
  const receiver = await resolveReceiver(f.db, { userId: "alice", organizationId: null });
  if (!receiver) throw new Error("Missing account receiver");
  const events: RealtimeEvent[] = [];
  await s.manager.open(
    "account",
    receiver,
    (event) => events.push(event),
    () => {
      throw new Error("Unexpected failure");
    },
  );
  const before = s.mutations;
  await s.manager.message("account", { type: "presence.activity", activity: "active" });
  expect(s.mutations).toBe(before + 1);
  await writePresencePreferences(f.db, s.alice, { mode: "away" });
  await s.manager.receive({ type: "preferences", userId: "alice", organizationId: null });
  expect(s.events.at(-1)).toMatchObject({
    type: "change",
    organizationId: f.orgA,
    domain: "presence-preferences",
  });
  expect(events).toEqual([
    {
      version: 1,
      type: "change",
      id: expect.any(String),
      organizationId: null,
      domain: "presence-preferences",
    },
  ]);
});

test("presence renews healthy connections from existing pongs at thirty-second intervals only", async () => {
  const s = await fixture();
  const before = s.mutations;
  const now = Date.now();
  try {
    setSystemTime(new Date(now + 15_000));
    await s.manager.pong("alice");
    expect(s.mutations).toBe(before);
    setSystemTime(new Date(now + 30_001));
    await s.manager.pong("alice");
    expect(s.mutations).toBe(before + 1);
    await s.manager.pong("alice");
    expect(s.mutations).toBe(before + 1);
    setSystemTime(new Date(now + 60_002));
    await s.manager.pong("alice");
    expect(s.mutations).toBe(before + 2);
  } finally {
    setSystemTime();
  }
});

test("presence interests contain only authorized watched users and owner preferences and are released on replacement or close", async () => {
  const counts = new Map<string, number>();
  const s = await fixture({
    async retain(userId, kind) {
      const key = `${kind}:${userId}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    },
    async release(userId, kind) {
      const key = `${kind}:${userId}`;
      const remaining = (counts.get(key) ?? 0) - 1;
      if (remaining) counts.set(key, remaining);
      else counts.delete(key);
    },
  });
  expect([...counts]).toEqual([["preferences:alice", 1]]);
  await s.manager.message("alice", {
    type: "presence.watch",
    actorIds: [f.outsider, crypto.randomUUID()],
  });
  expect([...counts].sort(([a], [b]) => a.localeCompare(b))).toEqual([
    ["preferences:alice", 1],
    ["state:outsider", 1],
  ]);
  await s.manager.message("alice", { type: "presence.watch", actorIds: [f.outsider] });
  expect(counts.get("state:outsider")).toBe(1);
  await s.sharing.remove(s.channel.id, f.outsider);
  await s.manager.reauthorize();
  expect([...counts]).toEqual([["preferences:alice", 1]]);
  await s.manager.message("alice", { type: "presence.watch", actorIds: [f.bob] });
  expect(counts.get("state:bob")).toBe(1);
  await s.manager.close("alice");
  expect([...counts]).toEqual([]);
});

test("presence freshness SQL is coalesced per user across devices and healthy refreshes do not disconnect", async () => {
  const s = await fixture();
  const { db, queries } = recordQueries();
  const manager = createPresenceRealtime(db, s.store);
  const identity = await resolveReceiver(f.db, s.alice);
  if (!identity) throw new Error("Missing receiver");
  let failures = 0;
  const events: RealtimeEvent[] = [];
  for (const id of ["one", "two", "three"])
    await manager.open(
      id,
      identity,
      (event) => events.push(event),
      () => {
        failures++;
      },
    );
  queries.length = 0;
  const now = Date.now();
  try {
    setSystemTime(new Date(now + 30_001));
    await Promise.all(["one", "two", "three"].map((id) => Promise.resolve(manager.pong(id))));
    expect(queries).toEqual([]);
    setSystemTime(new Date(now + 60_002));
    await Promise.all(["one", "two", "three"].map((id) => Promise.resolve(manager.pong(id))));
    expect(queries).toHaveLength(1);
    expect(failures).toBe(0);
    expect(events).toEqual([]);
  } finally {
    setSystemTime();
    await Promise.all(["one", "two", "three"].map((id) => Promise.resolve(manager.close(id))));
  }
});

test("presence busy actor deltas cannot postpone visibility refresh for other watched users", async () => {
  const s = await fixture();
  await s.manager.message("alice", { type: "presence.watch", actorIds: [f.bob, f.outsider] });
  await writePresencePreferences(f.db, s.outsider, { partnerSharing: false });
  const now = Date.now();
  try {
    setSystemTime(new Date(now + 30_000));
    await s.manager.receive({ type: "state", userId: "bob", state: "active" });
    setSystemTime(new Date(now + 61_000));
    await s.manager.receive({ type: "state", userId: "bob", state: "active" });
    expect(s.events.at(-1)).toMatchObject({ entries: [[f.outsider, "offline"]] });
  } finally {
    setSystemTime();
  }
});

test("presence watched visibility cannot remain cached past its hard safety deadline", async () => {
  const s = await fixture();
  await s.manager.message("alice", { type: "presence.watch", actorIds: [f.outsider] });
  try {
    setSystemTime(new Date(Date.now() + 90_001));
    await s.manager.pong("alice");
    expect(s.failures).toBe(1);
  } finally {
    setSystemTime();
  }
});

test("presence dropped preference outbox hints cannot leave global offline or workspace visibility stale", async () => {
  const s = await fixture();
  const topic = `${environment.realtimeChannel}:presence-freshness-test:${crypto.randomUUID()}`;
  const store = createPresenceStore({ topic });
  const subscription = createPresenceSubscription(
    topic,
    (publication) => manager.receive(publication),
    () => {},
  );
  const manager = createPresenceRealtime(f.db, store, subscription);
  const viewer = await resolveReceiver(f.db, s.alice);
  const source = await resolveReceiver(f.db, s.outsider);
  if (!viewer || !source) throw new Error("Missing identities");
  const events: RealtimeEvent[] = [];
  const ownerEvents: RealtimeEvent[] = [];
  let failures = 0;
  const client = new RedisClient(environment.valkeyURL);
  await client.connect();
  const failedPublish = createRefreshPublisher(
    async () => {
      throw new Error("Only the publisher is unavailable");
    },
    () => {},
  );
  async function loseHint(input: Parameters<typeof writePresencePreferences>[2]) {
    const committed = await writePresencePreferences(f.db, s.outsider, input);
    if (!committed.outbox) throw new Error("Missing outbox");
    await failedPublish(committed.hints, committed.outbox);
    await f.db
      .update(realtimeOutbox)
      .set({ attempts: 12 })
      .where(eq(realtimeOutbox.id, committed.outbox.id));
    await claimOutbox(f.db);
    expect(
      await f.db.select().from(realtimeOutbox).where(eq(realtimeOutbox.id, committed.outbox.id)),
    ).toEqual([]);
  }
  const now = Date.now();
  try {
    await subscription.start();
    await manager.open(
      "viewer",
      viewer,
      (event) => events.push(event),
      () => {
        failures++;
      },
    );
    await manager.open(
      "source",
      source,
      (event) => ownerEvents.push(event),
      () => {
        failures++;
      },
    );
    await manager.message("source", { type: "presence.activity", activity: "active" });
    await manager.message("viewer", { type: "presence.watch", actorIds: [f.outsider] });
    expect(events.at(-1)).toMatchObject({ entries: [[f.outsider, "active"]] });
    await loseHint({ sharing: false });
    setSystemTime(new Date(now + 61_000));
    await Promise.all(
      ["source", "viewer"].map(async (id) => {
        await manager.pong(id);
      }),
    );
    await store.sweep();
    expect(events.at(-1)).toMatchObject({ entries: [[f.outsider, "offline"]] });
    expect(await store.mutate({ userId: "outsider" }, "read")).toBe("active");
    expect(ownerEvents.at(-1)).toMatchObject({ domain: "presence-preferences" });
    await loseHint({ sharing: true });
    setSystemTime(new Date(now + 122_000));
    await Promise.all(
      ["source", "viewer"].map(async (id) => {
        await manager.pong(id);
      }),
    );
    expect(events.at(-1)).toMatchObject({ entries: [[f.outsider, "active"]] });
    const ownerCount = ownerEvents.length;
    await loseHint({ mode: "offline" });
    setSystemTime(new Date(now + 183_000));
    await Promise.all(
      ["source", "viewer"].map(async (id) => {
        await manager.pong(id);
      }),
    );
    await store.sweep();
    expect(await store.mutate({ userId: "outsider" }, "read")).toBe("offline");
    expect(events.at(-1)).toMatchObject({ entries: [[f.outsider, "offline"]] });
    expect(ownerEvents.length).toBeGreaterThan(ownerCount);
    expect(failures).toBe(0);
  } finally {
    setSystemTime();
    await manager.close("source");
    await manager.close("viewer");
    subscription.stop();
    const keys = await client.send("KEYS", [`${topic}:*`]);
    if (Array.isArray(keys) && keys.length) await client.send("DEL", keys.map(String));
    store.close();
    client.close();
  }
});

test("presence durable preference replay recovers publisher failure and reads latest privacy before notifying watchers and owners", async () => {
  const s = await fixture();
  await s.manager.message("alice", { type: "presence.watch", actorIds: [f.outsider] });
  const owner = await resolveReceiver(f.db, s.outsider);
  if (!owner) throw new Error("Missing owner");
  const ownerEvents: RealtimeEvent[] = [];
  await s.manager.open(
    "owner",
    owner,
    (event) => ownerEvents.push(event),
    () => {
      throw new Error("Unexpected failure");
    },
  );
  const committed = await writePresencePreferences(f.db, s.outsider, { sharing: false });
  if (!committed.outbox) throw new Error("Missing preference outbox");
  let available = false;
  const publish = createRefreshPublisher(
    async (message) => {
      if (!available) throw new Error("Publisher unavailable");
      const changes = z
        .array(
          z.object({
            id: z.uuid(),
            audience: realtimeAudience,
            domain: realtimeDomain,
          }),
        )
        .parse(JSON.parse(message));
      for (const change of changes)
        if (change.domain === "presence-preferences" && change.audience[0] === "user")
          await s.manager.preferencesChanged(change.audience[1]);
    },
    () => {},
    {
      record: async () => {
        throw new Error("Committed writes already have an outbox");
      },
      finish: (id) => finishOutbox(f.db, id),
    },
  );
  await publish(committed.hints, committed.outbox);
  expect(
    await f.db.select().from(realtimeOutbox).where(eq(realtimeOutbox.id, committed.outbox.id)),
  ).toHaveLength(1);
  expect(s.events.at(-1)).toMatchObject({ entries: [[f.outsider, "active"]] });
  expect(ownerEvents).toEqual([]);
  available = true;
  await publish(committed.hints, committed.outbox);
  expect(s.events.at(-1)).toMatchObject({ entries: [[f.outsider, "offline"]] });
  expect(ownerEvents.at(-1)).toMatchObject({ type: "change", domain: "presence-preferences" });
  expect(
    await f.db.select().from(realtimeOutbox).where(eq(realtimeOutbox.id, committed.outbox.id)),
  ).toEqual([]);
});

test("presence snapshots read a globally shared user key once for multiple authorized actor aliases", async () => {
  const s = await fixture();
  await f.db
    .insert(member)
    .values({ id: "outsider-a", userId: "outsider", organizationId: f.orgA });
  const alias = await ensureHumanActor(f.db, { userId: "outsider", organizationId: f.orgA });
  const before = s.mutations;
  await s.manager.message("alice", {
    type: "presence.watch",
    actorIds: [f.outsider, alias.entityId],
  });
  expect(s.mutations).toBe(before + 1);
  expect(s.events.at(-1)).toMatchObject({
    entries: expect.arrayContaining([
      [f.outsider, "active"],
      [alias.entityId, "active"],
    ]),
  });
});

test("presence cache loss closes the live socket and a fresh fenced connection restores availability", async () => {
  const s = await fixture();
  const topic = `${environment.realtimeChannel}:presence-reconnect-test:${crypto.randomUUID()}`;
  const store = createPresenceStore({ topic });
  const manager = createPresenceRealtime(f.db, store);
  const identity = await resolveReceiver(f.db, s.alice);
  if (!identity) throw new Error("Missing receiver");
  const hub = createRealtimeHub({
    authenticate: async () => identity,
    recipients: async () => () => true,
    reportFailure: () => {
      throw new Error("Unexpected hub failure");
    },
    presence: manager,
  });
  const client = new RedisClient(environment.valkeyURL);
  await client.connect();
  const closed = Promise.withResolvers<number>();
  const transport = {
    send: (data: string) => data.length,
    close: (code: number) => {
      closed.resolve(code);
    },
    terminate() {},
    ping() {},
    bufferedAmount: () => 0,
  };
  try {
    const old = await hub.reserve(new Headers(), f.orgA, true);
    if (!old) throw new Error("Missing old connection");
    await hub.open(old, transport);
    await manager.message(old.id, { type: "presence.activity", activity: "active" });
    await client.send("DEL", [`${topic}:connection:${old.id}`]);
    setSystemTime(new Date(Date.now() + 30_001));
    hub.pong(old);
    expect(await closed.promise).toBe(1012);
    expect(hub.size).toBe(0);
    setSystemTime();
    const fresh = await hub.reserve(new Headers(), f.orgA, true);
    if (!fresh) throw new Error("Missing fresh connection");
    expect(fresh.id).not.toBe(old.id);
    await hub.open(fresh, transport);
    await manager.message(fresh.id, { type: "presence.activity", activity: "active" });
    expect(await store.mutate({ userId: "alice" }, "read")).toBe("active");
    await manager.close(fresh.id);
  } finally {
    setSystemTime();
    hub.stop();
    const keys = await client.send("KEYS", [`${topic}:*`]);
    if (Array.isArray(keys) && keys.length) await client.send("DEL", keys.map(String));
    store.close();
    client.close();
  }
});

test("presence a delivered access change clears a revoked partner even when viewer identity stays valid", async () => {
  const s = await fixture();
  const identity = await resolveReceiver(f.db, s.alice);
  if (!identity) throw new Error("Missing viewer");
  const hub = createRealtimeHub({
    authenticate: async () => identity,
    recipients: async () => () => true,
    reportFailure: () => {
      throw new Error("Unexpected failure");
    },
    presence: s.manager,
  });
  const topic = `${environment.realtimeChannel}:presence-access-test:${crypto.randomUUID()}`;
  const subscription = createRealtimeSubscription({
    topic,
    receive: (changes) => dispatchRealtimeChanges(hub, s.manager, changes),
    setAvailable: (available) => hub.setAvailable(available),
  });
  const client = new RedisClient(environment.valkeyURL);
  await client.connect();
  const cleared = Promise.withResolvers<void>();
  try {
    await subscription.start();
    const connection = await hub.reserve(new Headers(), f.orgA, true);
    if (!connection) throw new Error("Missing connection");
    const events: RealtimeEvent[] = [];
    await hub.open(connection, {
      send(data) {
        const event = realtimeEvent.parse(JSON.parse(data));
        events.push(event);
        if (
          event.type === "presence" &&
          event.entries.some(([id, state]) => id === f.outsider && state === "offline")
        )
          cleared.resolve();
        return data.length;
      },
      close() {},
      terminate() {},
      ping() {},
      bufferedAmount: () => 0,
    });
    await s.manager.message(connection.id, { type: "presence.watch", actorIds: [f.outsider] });
    expect(events.at(-1)).toMatchObject({ entries: [[f.outsider, "active"]] });
    await s.sharing.remove(s.channel.id, f.outsider);
    await client.publish(
      topic,
      JSON.stringify([
        {
          id: crypto.randomUUID(),
          audience: ["organization", f.orgA],
          domain: "access",
        },
      ]),
    );
    await cleared.promise;
    expect(events.at(-1)).toMatchObject({ entries: [[f.outsider, "offline"]] });
    expect(hub.size).toBe(1);
  } finally {
    subscription.stop();
    hub.stop();
    client.close();
  }
});

test("presence preference application failure disconnects stale watchers and recovery reloads current SQL privacy", async () => {
  const s = await fixture();
  const identity = await resolveReceiver(f.db, s.alice);
  if (!identity) throw new Error("Missing viewer");
  const hub = createRealtimeHub({
    authenticate: async () => identity,
    recipients: async () => () => true,
    reportFailure: () => {
      throw new Error("Unexpected failure");
    },
    presence: s.manager,
  });
  const topic = `${environment.realtimeChannel}:presence-apply-test:${crypto.randomUUID()}`;
  let ready = false;
  let lost = false;
  const recovered = Promise.withResolvers<void>();
  const subscription = createRealtimeSubscription({
    topic,
    receive: (changes) => dispatchRealtimeChanges(hub, s.manager, changes),
    setAvailable(available) {
      hub.setAvailable(available);
      if (!available && ready) lost = true;
      if (available && lost) recovered.resolve();
      if (available) ready = true;
    },
  });
  const client = new RedisClient(environment.valkeyURL);
  await client.connect();
  const closed = Promise.withResolvers<void>();
  const events: RealtimeEvent[] = [];
  const transport = {
    send(data: string) {
      events.push(realtimeEvent.parse(JSON.parse(data)));
      return data.length;
    },
    close() {
      closed.resolve();
    },
    terminate() {},
    ping() {},
    bufferedAmount: () => 0,
  };
  try {
    await subscription.start();
    const old = await hub.reserve(new Headers(), f.orgA, true);
    if (!old) throw new Error("Missing old connection");
    await hub.open(old, transport);
    await s.manager.message(old.id, { type: "presence.watch", actorIds: [f.outsider] });
    const committed = await writePresencePreferences(f.db, s.outsider, { sharing: false });
    const mutate = s.store.mutate;
    s.store.mutate = async () => {
      throw new Error("Valkey write failed");
    };
    await client.publish(topic, JSON.stringify(committed.outbox?.changes));
    await closed.promise;
    expect(hub.size).toBe(0);
    s.store.mutate = mutate;
    await recovered.promise;
    const fresh = await hub.reserve(new Headers(), f.orgA, true);
    if (!fresh) throw new Error("Missing fresh connection");
    await hub.open(fresh, transport);
    await s.manager.message(fresh.id, { type: "presence.watch", actorIds: [f.outsider] });
    expect(events.at(-1)).toMatchObject({ entries: [[f.outsider, "offline"]] });
  } finally {
    subscription.stop();
    hub.stop();
    client.close();
  }
});
