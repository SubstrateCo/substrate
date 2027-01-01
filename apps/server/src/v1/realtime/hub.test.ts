import { compatibilityPolicy } from "@substrate/contracts/compatibility";
import type { PresenceClientMessage } from "@substrate/contracts/presence";
import { attentionHint, realtimeEvent, realtimeKeys } from "@substrate/contracts/realtime";
import type { RealtimeEvent, RealtimeMessage } from "@substrate/contracts/realtime";
import type { RealtimeReceiver } from "@substrate/database/realtime";

import { createRealtimeHub } from "./hub";
import type { Change, HubDependencies, Transport } from "./hub";
import { testReceiver } from "./test-support";
import { afterEach, expect, setSystemTime, test } from "bun:test";
import { rejects } from "node:assert/strict";

afterEach(() => {
  setSystemTime();
});

function expireSessionChecks() {
  setSystemTime(new Date(Date.now() + 5));
}

function fixture(options: Parameters<typeof createRealtimeHub>[1] = {}) {
  const sessions = new Map<string, RealtimeReceiver>();
  let failures = 0;
  let checks = 0;
  const deps: HubDependencies = {
    authenticate: async (headers, organizationId) => {
      checks++;
      const identity = sessions.get(headers.get("cookie") ?? "");
      return identity?.organizationId === organizationId ? identity : null;
    },
    recipients: async () => () => true,
    reportFailure: () => {
      failures++;
    },
  };
  const hub = createRealtimeHub(deps, options);
  async function connect(userId = "user", organizationId: string | null = "org") {
    const cookie = `${userId}-${organizationId}`;
    sessions.set(
      cookie,
      testReceiver({ userId, organizationId, actorId: organizationId && `${userId}-actor` }),
    );
    const connection = await hub.reserve(new Headers({ cookie }), organizationId);
    if (!connection) throw new Error("Reservation rejected");
    const events: RealtimeMessage[] = [];
    const closed: number[] = [];
    let buffered = 0;
    let terminated = false;
    let pings = 0;
    const pinged = Promise.withResolvers<void>();
    const transport: Transport = {
      send: (data) => {
        events.push(JSON.parse(data));
        return data.length;
      },
      close: (code) => {
        closed.push(code);
      },
      terminate: () => {
        terminated = true;
      },
      ping: () => {
        pings++;
        pinged.resolve();
      },
      bufferedAmount: () => buffered,
    };
    await hub.open(connection, transport);
    return {
      connection,
      cookie,
      events,
      closed,
      transport,
      backlog(bytes: number) {
        buffered = bytes;
      },
      get terminated() {
        return terminated;
      },
      get pings() {
        return pings;
      },
      pinged: pinged.promise,
    };
  }
  const publish = (audience: Change["audience"], domain: Change["domain"] = "messaging") =>
    hub.publish({ id: crypto.randomUUID(), audience, domain });
  return {
    hub,
    deps,
    sessions,
    connect,
    publish,
    get failures() {
      return failures;
    },
    get checks() {
      return checks;
    },
  };
}

test("presence is opt-in: legacy clients receive no new preference domain or presence hook", async () => {
  const f = fixture();
  const opened: string[] = [];
  const messages: unknown[] = [];
  const closed: string[] = [];
  f.deps.presence = {
    open: async (id) => {
      opened.push(id);
    },
    close: (id) => {
      closed.push(id);
      return Promise.resolve();
    },
    pong: () => Promise.resolve(),
    message: (_id, message) => {
      messages.push(message);
      return Promise.resolve();
    },
    receive: async () => {},
    reauthorize: async () => {},
    preferencesChanged: async () => {},
  };
  const legacy = await f.connect();
  const connection = await f.hub.reserve(new Headers({ cookie: legacy.cookie }), "org", true);
  if (!connection) throw new Error("Reservation rejected");
  const events: RealtimeEvent[] = [];
  await f.hub.open(connection, {
    ...legacy.transport,
    send: (data) => {
      events.push(JSON.parse(data));
      return data.length;
    },
  });
  expect(opened).toEqual([connection.id]);
  await f.publish(realtimeKeys.user("user"), "presence-preferences");
  expect(legacy.events).toMatchObject([{ version: 1, type: "ready" }]);
  expect(events.at(-1)).toMatchObject({ type: "change", domain: "presence-preferences" });
  const message: PresenceClientMessage = { type: "presence.activity", activity: "active" };
  f.hub.message(connection, message);
  expect(messages).toEqual([message]);
  f.hub.close(connection);
  f.hub.close(connection);
  expect(closed).toEqual([connection.id]);
  await f.hub.stop();
});

test("shutdown waits for disconnected viewers and active presence leases", async () => {
  const f = fixture();
  const ended: string[] = [];
  const release = async (kind: string) => {
    await Bun.sleep(0);
    ended.push(kind);
  };
  f.deps.viewing = {
    extend: async () => 0,
    end: async () => {
      await release("view");
      return 1;
    },
  };
  f.deps.presence = {
    async open() {},
    close: () => release("presence"),
    pong() {},
    message() {},
    async receive() {},
    async reauthorize() {},
    async preferencesChanged() {},
  };
  const desk = await f.connect();
  const active = await f.hub.reserve(new Headers({ cookie: desk.cookie }), "org", true);
  if (!active) throw new Error("Reservation rejected");
  await f.hub.open(active, desk.transport);
  f.hub.message(desk.connection, { type: "viewing", views: [{ conversationId: timeline }] });
  f.hub.close(desk.connection);
  await f.hub.stop();
  expect(ended.sort()).toEqual(["presence", "view"]);
  expect(desk.terminated).toBe(true);
});

test("routes server-owned audiences and authorizes each viewer in their own workspace", async () => {
  const f = fixture();
  const owner = await f.connect("owner", "org-a");
  const guest = await f.connect("guest", "org-b");
  const denied = await f.connect("denied", "org-b");
  const account = await f.connect("guest", null);
  f.deps.recipients = async (audience) => (identity) => {
    if (audience[0] === "conversation") return identity.userId !== "denied";
    if (audience[0] === "actor") return identity.userId === "owner";
    return true;
  };
  await f.publish(realtimeKeys.organization("org-a"), "tasks");
  await f.publish(realtimeKeys.conversation("shared"));
  await f.publish(realtimeKeys.actor("org-a", "owner-actor"), "notifications");
  await f.publish(realtimeKeys.user("guest"), "profile");
  expect(owner.events.slice(1)).toMatchObject([
    { domain: "tasks", organizationId: "org-a" },
    { domain: "messaging", organizationId: "org-a", conversationId: "shared" },
    { domain: "notifications", organizationId: "org-a" },
  ]);
  expect(guest.events.slice(1)).toMatchObject([
    { domain: "messaging", organizationId: "org-b", conversationId: "shared" },
    { domain: "profile", organizationId: "org-b" },
  ]);
  expect(denied.events).toMatchObject([{ version: 1, type: "ready" }]);
  expect(account.events.slice(1)).toMatchObject([{ domain: "profile", organizationId: null }]);
  await f.hub.stop();
});

test("notification attention reaches only the recipient across workspaces without forwarding workspace content", async () => {
  const f = fixture();
  const source = await f.connect("owner", "org-a");
  const otherWorkspace = await f.connect("owner", "org-b");
  const account = await f.connect("owner", null);
  const otherPerson = await f.connect("other", "org-a");
  await f.publish(realtimeKeys.actor("org-a", "owner-actor"), "notifications");
  await f.hub.publish({
    id: crypto.randomUUID(),
    ...attentionHint("owner", "org-a"),
  });
  expect(source.events.slice(1)).toMatchObject([
    { domain: "notifications", organizationId: "org-a" },
    { domain: "attention", organizationId: "org-a", workOrganizationId: "org-a" },
  ]);
  for (const [viewer, organizationId] of [
    [otherWorkspace, "org-b"],
    [account, null],
  ] as const) {
    expect(viewer.events.slice(1)).toEqual([
      {
        version: 1,
        type: "change",
        id: expect.any(String),
        organizationId,
        domain: "attention",
        workOrganizationId: "org-a",
        cursor: expect.any(String),
      },
    ]);
  }
  expect(otherPerson.events.slice(1)).toEqual([]);
  await f.hub.stop();
});

test("changes forward their record identifiers, which the client contract accepts", async () => {
  const f = fixture();
  const viewer = await f.connect();
  await f.hub.publish({
    id: crypto.randomUUID(),
    audience: realtimeKeys.organization("org"),
    domain: "records",
    availabilityObject: "contact",
  });
  expect(realtimeEvent.parse(viewer.events.pop())).toMatchObject({
    domain: "records",
    availabilityObject: "contact",
    organizationId: "org",
  });
  await f.hub.publish({
    id: crypto.randomUUID(),
    audience: realtimeKeys.conversation("conversation"),
    domain: "messaging",
    scope: "reactions",
    messageId: "message",
    threadId: null,
  });
  const [, event] = viewer.events;
  expect(realtimeEvent.parse(event)).toMatchObject({
    conversationId: "conversation",
    scope: "reactions",
    messageId: "message",
    threadId: null,
  });
  await f.hub.publish({
    id: crypto.randomUUID(),
    audience: realtimeKeys.actor("org", "user-actor"),
    domain: "messaging",
    scope: "read",
    conversationId: "conversation",
  });
  expect(realtimeEvent.parse(viewer.events.pop())).toMatchObject({
    conversationId: "conversation",
    scope: "read",
  });
  const elsewhere = await f.connect("user", "other-org");
  await f.hub.publish({
    id: crypto.randomUUID(),
    audience: realtimeKeys.entity("org", "project"),
    domain: "tasks",
    projectId: "project",
    taskIds: ["task"],
    taskAspects: ["status"],
  });
  expect(realtimeEvent.parse(viewer.events[2])).toMatchObject({
    domain: "tasks",
    projectId: "project",
    taskIds: ["task"],
    taskAspects: ["status"],
  });
  expect(elsewhere.events).toMatchObject([{ version: 1, type: "ready" }]);
  await f.hub.publish({
    id: crypto.randomUUID(),
    audience: realtimeKeys.entity("org", "contact"),
    domain: "records",
    entityType: "contact",
    entityId: "contact",
    location: null,
    aspects: ["related", "activity"],
  });
  expect(realtimeEvent.parse(viewer.events[3])).toMatchObject({
    domain: "records",
    entityType: "contact",
    entityId: "contact",
    location: null,
    aspects: ["related", "activity"],
  });
  expect(elsewhere.events).toMatchObject([{ version: 1, type: "ready" }]);
  await f.hub.stop();
});

function drift(f: ReturnType<typeof fixture>, peers: { cookie: string }[]) {
  const [revoked, moved, recreated] = peers;
  f.sessions.delete(revoked!.cookie);
  f.sessions.set(
    moved!.cookie,
    testReceiver({ userId: "moved", organizationId: "other", actorId: "moved-actor" }),
  );
  f.sessions.set(
    recreated!.cookie,
    testReceiver({ userId: "recreated", organizationId: "org", actorId: "replacement-actor" }),
  );
}

test("revocation and workspace drift stop delivery by the next session check", async () => {
  const f = fixture();
  const peers = [
    await f.connect("revoked"),
    await f.connect("moved"),
    await f.connect("recreated"),
  ];
  expect(f.checks).toBe(3);
  drift(f, peers);
  await f.publish(realtimeKeys.organization("org"));
  expect(f.checks).toBe(3);
  for (const peer of peers) expect(peer.events).toHaveLength(2);
  for (const peer of peers) f.hub.pong(peer.connection);
  await f.hub.tick(Date.now() + 60_000);
  expect(f.checks).toBe(3);
  for (const peer of peers) f.hub.pong(peer.connection);
  await f.hub.tick(Date.now() + 5 * 60_000);
  await f.publish(realtimeKeys.organization("org"));
  for (const peer of peers) {
    expect(peer.events.filter((event) => event.type !== "heartbeat")).toHaveLength(2);
    expect(peer.closed).toEqual([1008]);
  }
  expect(f.checks).toBe(6);
  expect(f.hub.size).toBe(0);
});

test("a session is checked again when it expires, before the backstop", async () => {
  const f = fixture({ heartbeatMs: 1 });
  const start = Date.now();
  const authenticate = f.deps.authenticate.bind(f.deps);
  f.deps.authenticate = async (headers, organizationId) => {
    const identity = await authenticate(headers, organizationId);
    return identity && { ...identity, sessionExpiresAt: start + 30_000 };
  };
  const peer = await f.connect("expiring");
  f.sessions.delete(peer.cookie);
  await f.hub.tick(start + 29_999);
  f.hub.pong(peer.connection);
  expect(peer.closed).toEqual([]);
  await f.hub.tick(start + 30_000);
  expect(peer.closed).toEqual([1008]);
  expect(f.checks).toBe(2);
});

test("an organization hint, which includes its deletion, rechecks the session before delivery", async () => {
  const f = fixture();
  const removed = await f.connect("removed");
  const live = await f.connect("live");
  f.sessions.delete(removed.cookie);
  await f.publish(realtimeKeys.organization("org"), "organization");
  expect(removed.closed).toEqual([1008]);
  expect(live.events.slice(1)).toMatchObject([{ domain: "organization" }]);
  await f.hub.stop();
});

for (const domain of ["session", "access"] as const) {
  test(`${domain} hints to a person recheck their session before delivery`, async () => {
    const f = fixture();
    const peers = [
      await f.connect("revoked"),
      await f.connect("moved"),
      await f.connect("recreated"),
    ];
    const live = await f.connect("live");
    drift(f, peers);
    for (const user of ["revoked", "moved", "recreated", "live"])
      await f.publish(realtimeKeys.user(user), domain);
    for (const peer of peers) {
      expect(peer.events).toMatchObject([{ version: 1, type: "ready" }]);
      expect(peer.closed).toEqual([1008]);
    }
    expect(live.events.slice(1)).toMatchObject([{ domain }]);
    expect(f.hub.size).toBe(1);
    await f.hub.stop();
  });
}

test("a pending forced check blocks ordinary delivery even while the session is fresh", async () => {
  const f = fixture();
  const peer = await f.connect();
  const checking = Promise.withResolvers<void>();
  const revoked = Promise.withResolvers<null>();
  f.deps.authenticate = () => {
    checking.resolve();
    return revoked.promise;
  };
  const forced = f.publish(realtimeKeys.user("user"), "session");
  await checking.promise;
  const ordinary = f.publish(realtimeKeys.organization("org"));
  await Bun.sleep(0);
  revoked.resolve(null);
  await Promise.all([forced, ordinary]);
  expect(peer.events).toMatchObject([{ type: "ready" }]);
  expect(peer.closed).toEqual([1008]);
  await f.hub.stop();
});

test("a late session lookup cannot extend the expiry from a newer forced check", async () => {
  const f = fixture({ heartbeatMs: 1 });
  const peer = await f.connect();
  const checking = Promise.withResolvers<void>();
  const older = Promise.withResolvers<RealtimeReceiver>();
  f.deps.authenticate = () => {
    checking.resolve();
    return older.promise;
  };
  const expiry = Date.now() + 30_000;
  const first = f.publish(realtimeKeys.organization("org"), "organization");
  await checking.promise;
  f.deps.authenticate = async () => ({ ...peer.connection.identity, sessionExpiresAt: expiry });
  await f.publish(realtimeKeys.user("user"), "session");
  older.resolve(peer.connection.identity);
  await first;
  expect(peer.events.slice(1)).toMatchObject([{ domain: "session" }, { domain: "organization" }]);
  f.deps.authenticate = async () => null;
  await f.hub.tick(expiry);
  expect(peer.closed).toEqual([1008]);
  await f.hub.stop();
});

test("an access hint to a workspace, actor or record names grants and checks no session", async () => {
  const f = fixture();
  const [first, second] = [await f.connect("first"), await f.connect("second")];
  const checks = f.checks;
  await f.publish(realtimeKeys.organization("org"), "access");
  await f.publish(realtimeKeys.actor("org", "first-actor"), "access");
  await f.publish(realtimeKeys.entity("org", "project"), "access");
  expect(f.checks - checks).toBe(0);
  expect(first.events.slice(1)).toMatchObject([
    { domain: "access" },
    { domain: "access" },
    { domain: "access" },
  ]);
  expect(second.events.slice(1)).toMatchObject([{ domain: "access" }, { domain: "access" }]);
  await f.hub.stop();
});

test("an actor hint only considers the targeted actor, not every connection in the organization", async () => {
  const f = fixture();
  const seenCandidates: (string | null)[][] = [];
  f.deps.recipients = async (_audience, candidates) => {
    seenCandidates.push(candidates.map((c) => c.actorId));
    return () => true;
  };
  await f.connect("first");
  await f.connect("second");
  await f.connect("third");
  await f.publish(realtimeKeys.actor("org", "first-actor"), "notifications");
  expect(seenCandidates).toEqual([["first-actor"]]);
  await f.hub.stop();
});

test("a conversation change to fifty other-workspace connections resolves its audience once without session lookups", async () => {
  const f = fixture();
  let resolved = 0;
  f.deps.recipients = async () => {
    resolved++;
    return (identity) => identity.organizationId === "org";
  };
  const member = await f.connect("member", "org");
  const others = [];
  for (let index = 0; index < 50; index++)
    others.push(await f.connect(`other-${index}`, `o${index}`));
  const checks = f.checks;
  await f.publish(realtimeKeys.conversation("shared"));
  expect(resolved).toBe(1);
  expect(f.checks - checks).toBe(0);
  expect(member.events.slice(1)).toMatchObject([{ conversationId: "shared" }]);
  for (const other of others) expect(other.events).toHaveLength(1);
  await f.hub.stop();
});

test("a change checks only the stale sessions of its recipients", async () => {
  const f = fixture({ sessionCheckMs: 1 });
  f.deps.recipients = async () => (identity) => identity.userId === "member";
  const member = await f.connect("member", "org");
  const others = [];
  for (let index = 0; index < 5; index++) others.push(await f.connect(`other-${index}`, "org"));
  expireSessionChecks();
  const checked: string[] = [];
  const authenticate = f.deps.authenticate.bind(f.deps);
  f.deps.authenticate = async (headers, organizationId) => {
    checked.push(headers.get("cookie") ?? "");
    return authenticate(headers, organizationId);
  };
  await f.publish(realtimeKeys.conversation("shared"));
  await f.publish(realtimeKeys.organization("org"), "organization");
  expect(checked).toEqual([member.cookie, member.cookie]);
  expect(member.events.slice(1)).toMatchObject([
    { conversationId: "shared" },
    { domain: "organization" },
  ]);
  for (const other of others) expect(other.events).toHaveLength(1);
  await f.hub.stop();
});

test("each audience considers each candidate once and delivers all authorized changes", async () => {
  const f = fixture();
  const asked: Record<string, string[]> = {};
  f.deps.recipients = async (audience, candidates) => {
    (asked[audience[0]] ??= []).push(...candidates.map((candidate) => candidate.userId));
    return (identity) => identity.userId !== "reader-b";
  };
  const readers = [await f.connect("reader-a", "org"), await f.connect("reader-b", "org")];
  const elsewhere = await f.connect("elsewhere", "other-org");
  const first = crypto.randomUUID();
  const second = crypto.randomUUID();
  await f.hub.publish(
    { id: first, audience: realtimeKeys.entity("org", "record"), domain: "records" },
    { id: crypto.randomUUID(), audience: realtimeKeys.organization("other-org"), domain: "access" },
    { id: second, audience: realtimeKeys.entity("org", "record"), domain: "records" },
  );
  expect(readers[0]!.events.slice(1)).toMatchObject([{ id: first }, { id: second }]);
  expect(readers[1]!.events).toHaveLength(1);
  expect(elsewhere.events).toHaveLength(2);
  expect(asked).toEqual({ entity: ["reader-a", "reader-b"], organization: ["elsewhere"] });
  await f.hub.stop();
});

test("colons in workspace and entity IDs keep recipient filters separate", async () => {
  const f = fixture();
  const first = await f.connect("first", "org:team");
  const second = await f.connect("second", "org");
  f.deps.recipients = async (audience) => (identity) => identity.organizationId === audience[1];
  const firstId = crypto.randomUUID();
  const secondId = crypto.randomUUID();
  await f.hub.publish(
    { id: firstId, audience: realtimeKeys.entity("org:team", "record"), domain: "records" },
    { id: secondId, audience: realtimeKeys.entity("org", "team:record"), domain: "records" },
  );
  expect(first.events.slice(1)).toMatchObject([{ type: "change", id: firstId }]);
  expect(second.events.slice(1)).toMatchObject([{ type: "change", id: secondId }]);
  await f.hub.stop();
});

test("a batch checks each stale session once, resolves each audience once and keeps event order", async () => {
  const f = fixture({ sessionCheckMs: 1 });
  let resolved = 0;
  f.deps.recipients = async () => {
    resolved++;
    return () => true;
  };
  const first = await f.connect("first");
  const second = await f.connect("second");
  expireSessionChecks();
  const checks = f.checks;
  await f.hub.publish(
    { id: crypto.randomUUID(), audience: realtimeKeys.organization("org"), domain: "tasks" },
    { id: crypto.randomUUID(), audience: realtimeKeys.organization("org"), domain: "context" },
    { id: crypto.randomUUID(), audience: realtimeKeys.conversation("c"), domain: "messaging" },
  );
  expect(f.checks - checks).toBe(2);
  expect(resolved).toBe(2);
  for (const peer of [first, second])
    expect(peer.events.slice(1).map((event) => event.type === "change" && event.domain)).toEqual([
      "tasks",
      "context",
      "messaging",
    ]);
  await f.hub.stop();
});

test("session checks during delivery run with bounded concurrency", async () => {
  const f = fixture({ sessionCheckMs: 1, maxConcurrentChecks: 2 });
  const peers = [];
  for (let index = 0; index < 6; index++) peers.push(await f.connect(`user-${index}`));
  expireSessionChecks();
  const authenticate = f.deps.authenticate.bind(f.deps);
  const gate = Promise.withResolvers<void>();
  const saturated = Promise.withResolvers<void>();
  let active = 0;
  let peak = 0;
  f.deps.authenticate = async (headers, organizationId) => {
    peak = Math.max(peak, ++active);
    if (active === 2) saturated.resolve();
    await gate.promise;
    active--;
    return authenticate(headers, organizationId);
  };
  const delivery = f.publish(realtimeKeys.organization("org"));
  await saturated.promise;
  expect(active).toBe(2);
  gate.resolve();
  await delivery;
  expect(peak).toBe(2);
  for (const peer of peers) expect(peer.events).toHaveLength(2);
  await f.hub.stop();
});

test("heartbeat pings without a session lookup until the session check is due", async () => {
  const f = fixture({ heartbeatMs: 10, sessionCheckMs: 30 });
  const live = await f.connect("live");
  const start = Date.now();
  const checks = f.checks;
  await f.hub.tick(start + 1);
  f.hub.pong(live.connection);
  await f.hub.tick(start + 12);
  f.hub.pong(live.connection);
  expect(f.checks - checks).toBe(0);
  await f.hub.tick(start + 31);
  expect(f.checks - checks).toBe(1);
  expect(live.pings).toBe(3);
  await f.hub.stop();
});

test("each heartbeat also sends a message that browsers can see", async () => {
  const f = fixture({ heartbeatMs: 10, sessionCheckMs: 30 });
  const live = await f.connect("live");
  const start = Date.now();
  await f.hub.tick(start + 1);
  f.hub.pong(live.connection);
  await f.hub.tick(start + 12);
  const heartbeats = live.events.filter((event) => event.type === "heartbeat");
  expect(heartbeats).toHaveLength(2);
  for (const heartbeat of heartbeats)
    expect(heartbeat).toEqual({
      version: 1,
      type: "heartbeat",
      compatibility: compatibilityPolicy,
      cursor: expect.stringMatching(/:0$/),
    });
  await f.hub.stop();
});

test("heartbeat rechecks idle sessions and terminates peers that do not pong", async () => {
  const f = fixture({ heartbeatMs: 10, sessionCheckMs: 10 });
  const dead = await f.connect("dead");
  const revoked = await f.connect("revoked");
  const live = await f.connect("live");
  const start = Date.now();
  await f.hub.tick(start + 1);
  f.hub.pong(live.connection);
  f.hub.pong(revoked.connection);
  f.sessions.delete(revoked.cookie);
  await f.hub.tick(start + 11);
  expect(dead.terminated).toBe(true);
  expect(dead.closed).toEqual([1001]);
  expect(revoked.closed).toEqual([1008]);
  expect(live.closed).toEqual([]);
  expect(live.pings).toBe(2);
  await f.hub.stop();
});

test("a slow heartbeat session check does not delay pings to other connections", async () => {
  const f = fixture({ sessionCheckMs: 1 });
  const slow = await f.connect("slow");
  const fast = await f.connect("fast");
  expireSessionChecks();
  const gate = Promise.withResolvers<void>();
  const authenticate = f.deps.authenticate.bind(f.deps);
  f.deps.authenticate = async (headers, organizationId) => {
    if (headers.get("cookie") === slow.cookie) await gate.promise;
    return authenticate(headers, organizationId);
  };
  const tick = f.hub.tick();
  await fast.pinged;
  expect(fast.pings).toBe(1);
  expect(slow.pings).toBe(0);
  gate.resolve();
  await tick;
  expect(slow.pings).toBe(1);
  await f.hub.stop();
});

test("shutdown interrupts scheduled heartbeat checks without pinging a disconnected viewer", async () => {
  const f = fixture({ sessionCheckMs: 1, heartbeatMs: 5 });
  const peer = await f.connect();
  expireSessionChecks();
  const checking = Promise.withResolvers<void>();
  const blocked = Promise.withResolvers<RealtimeReceiver>();
  f.deps.authenticate = async () => {
    checking.resolve();
    return blocked.promise;
  };
  f.hub.start();
  await checking.promise;
  try {
    await f.hub.stop();
  } finally {
    blocked.resolve(peer.connection.identity);
  }
  expect(peer.terminated).toBe(true);
  expect(peer.pings).toBe(0);
  expect(f.failures).toBe(0);
});

test("bounds reservations and expires abandoned upgrades", async () => {
  const f = fixture({ maxConnections: 2, maxPerUser: 1 });
  const live = await f.connect();
  await rejects(f.hub.reserve(new Headers({ cookie: live.cookie }), "org"), {
    message: "Realtime capacity reached",
  });
  f.sessions.set(
    "pending",
    testReceiver({ userId: "pending", organizationId: null, actorId: null }),
  );
  const pending = await f.hub.reserve(new Headers({ cookie: "pending" }), null);
  expect(pending).not.toBeNull();
  const atCapacity = f.hub.reserve(new Headers({ cookie: "pending" }), null);
  await rejects(atCapacity, { message: "Realtime capacity reached" });
  await f.hub.tick(Date.now() + 20_000);
  expect(f.hub.size).toBe(1);
  const recovered = await f.hub.reserve(new Headers({ cookie: "pending" }), null);
  expect(recovered).not.toBeNull();
  await f.hub.stop();
});

test("disconnects slow peers and rejects client subscriptions without retaining work", async () => {
  const f = fixture({ maxBufferedBytes: 16 });
  const slow = await f.connect("slow");
  const client = await f.connect("client");
  slow.backlog(17);
  f.hub.unexpectedMessage(client.connection);
  await f.publish(realtimeKeys.organization("org"));
  expect(slow.events).toMatchObject([{ version: 1, type: "ready" }]);
  expect(slow.closed).toEqual([1013]);
  expect(client.closed).toEqual([1008]);
  expect(f.hub.size).toBe(0);
});

test("a synchronous audience failure only disconnects its own candidates", async () => {
  const f = fixture();
  const broken = await f.connect("broken");
  const live = await f.connect("live");
  f.deps.recipients = (audience) => {
    if (audience[1] === realtimeKeys.user("broken")[1]) throw new Error("unavailable");
    return Promise.resolve(() => true);
  };
  await f.hub.publish(
    { id: crypto.randomUUID(), audience: realtimeKeys.user("broken"), domain: "profile" },
    { id: crypto.randomUUID(), audience: realtimeKeys.user("live"), domain: "profile" },
  );
  expect(broken.closed).toEqual([1012]);
  expect(live.events.slice(1)).toMatchObject([{ domain: "profile" }]);
  expect(f.failures).toBe(1);
  await f.hub.stop();
});

test("authorization failures require resync instead of replaying the hint", async () => {
  const f = fixture();
  const viewer = await f.connect();
  f.deps.recipients = async () => {
    throw new Error("database unavailable");
  };
  await f.publish(realtimeKeys.conversation("private"));
  expect(f.failures).toBe(1);
  expect(viewer.events).toHaveLength(1);
  expect(viewer.closed).toEqual([1012]);
  expect(f.hub.size).toBe(0);
});

test("subscription loss disconnects clients and blocks upgrades until fan-out recovers", async () => {
  const f = fixture();
  const viewer = await f.connect();
  f.hub.setAvailable(false);
  expect(viewer.closed).toEqual([1012]);
  await rejects(f.hub.reserve(new Headers({ cookie: viewer.cookie }), "org"), {
    message: "Realtime capacity reached",
  });
  f.hub.setAvailable(true);
  const replacement = await f.connect();
  expect(replacement.events).toMatchObject([{ version: 1, type: "ready" }]);
  await f.hub.stop();
});

test("shutdown while authorization is pending prevents a late delivery", async () => {
  const f = fixture();
  const viewer = await f.connect();
  const gate = Promise.withResolvers<boolean>();
  const resolving = Promise.withResolvers<void>();
  f.deps.recipients = () => {
    resolving.resolve();
    return gate.promise.then((allowed) => () => allowed);
  };
  const pending = f.publish(realtimeKeys.user("user"));
  await resolving.promise;
  await f.hub.stop();
  await pending;
  gate.resolve(true);
  expect(f.failures).toBe(0);
  expect(viewer.events).toMatchObject([{ version: 1, type: "ready" }]);
  expect(viewer.terminated).toBe(true);
  await rejects(f.hub.reserve(new Headers({ cookie: viewer.cookie }), "org"), {
    message: "Realtime capacity reached",
  });
});

function recordViewing(f: ReturnType<typeof fixture>) {
  const extended: string[][] = [];
  const ended: string[][] = [];
  const keys = (views: { actorEntityId: string; conversationId: string; threadId?: string }[]) =>
    views.map((view) => `${view.actorEntityId}:${view.conversationId}:${view.threadId ?? ""}`);
  f.deps.viewing = {
    extend: async (views) => {
      extended.push(keys(views));
      return views.length;
    },
    end: async (views) => {
      ended.push(keys(views));
      return views.length;
    },
  };
  return { extended, ended };
}
const timeline = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";
const root = "00000000-0000-4000-8000-000000000003";

test("viewing connections hold their leases with one extension per tick, and none once silent", async () => {
  const f = fixture({ heartbeatMs: 30_000 });
  const viewing = recordViewing(f);
  const alice = await f.connect("alice");
  const bob = await f.connect("bob");
  f.hub.message(alice.connection, {
    type: "viewing",
    views: [{ conversationId: timeline }, { conversationId: timeline, threadId: root }],
  });
  f.hub.message(bob.connection, { type: "viewing", views: [{ conversationId: other }] });
  const start = Date.now();
  // Before: each viewer's client renewed over HTTP every 30 s. Now: one statement per tick here.
  await f.hub.tick(start);
  expect(viewing.extended).toEqual([
    [`alice-actor:${timeline}:`, `alice-actor:${timeline}:${root}`, `bob-actor:${other}:`],
  ]);
  setSystemTime(new Date(start + 26_000));
  f.hub.pong(bob.connection);
  await f.hub.tick(start + 26_000);
  expect(viewing.extended[1]).toEqual([`bob-actor:${other}:`]);
  await f.hub.tick(start + 61_000);
  expect(alice.closed).toEqual([1001]);
  expect(viewing.ended).toContainEqual([
    `alice-actor:${timeline}:`,
    `alice-actor:${timeline}:${root}`,
  ]);
  expect(f.failures).toBe(0);
  await f.hub.stop();
});

test("a failed viewing extension is reported and retried on the next tick", async () => {
  const f = fixture({ heartbeatMs: 30_000 });
  const viewing = recordViewing(f);
  const extend = f.deps.viewing!.extend.bind(f.deps.viewing);
  let attempts = 0;
  f.deps.viewing!.extend = async (views) => {
    attempts++;
    if (attempts === 1) throw new Error("database unavailable");
    return extend(views);
  };
  const alice = await f.connect("alice");
  f.hub.message(alice.connection, { type: "viewing", views: [{ conversationId: timeline }] });
  const start = Date.now();
  await f.hub.tick(start);
  expect(f.failures).toBe(1);
  expect(viewing.extended).toEqual([]);
  f.hub.pong(alice.connection);
  await f.hub.tick(start + 10_000);
  expect(viewing.extended).toEqual([[`alice-actor:${timeline}:`]]);
  expect(f.failures).toBe(1);
  expect(alice.closed).toEqual([]);
  await f.hub.stop();
});

test("a view that goes ends its lease, unless another connection of the person here still views it", async () => {
  const f = fixture();
  const viewing = recordViewing(f);
  const desk = await f.connect("alice");
  const laptop = await f.connect("alice");
  f.hub.message(desk.connection, {
    type: "viewing",
    views: [{ conversationId: timeline }, { conversationId: other }],
  });
  f.hub.message(laptop.connection, { type: "viewing", views: [{ conversationId: other }] });
  f.hub.message(desk.connection, { type: "viewing", views: [{ conversationId: timeline }] });
  expect(viewing.ended).toEqual([]);
  f.hub.message(desk.connection, { type: "viewing", views: [] });
  expect(viewing.ended).toEqual([[`alice-actor:${timeline}:`]]);
  f.hub.close(laptop.connection);
  expect(viewing.ended).toEqual([[`alice-actor:${timeline}:`], [`alice-actor:${other}:`]]);
  await f.hub.stop();
});
