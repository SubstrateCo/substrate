import { attentionHint, realtimeKeys, realtimeMessage } from "@substrate/contracts/realtime";
import type { RealtimeMessage, RealtimeReplay } from "@substrate/contracts/realtime";
import type { RealtimeReceiver } from "@substrate/database/realtime";

import { createRealtimeHub } from "./hub";
import type { Change, HubDependencies } from "./hub";
import { testReceiver } from "./test-support";
import { expect, test } from "bun:test";

function fixture(options: Parameters<typeof createRealtimeHub>[1] = {}) {
  let time = 1_000;
  const sessions = new Map<string, RealtimeReceiver>();
  let checks = 0;
  const deps: HubDependencies = {
    authenticate: async (headers, organizationId) => {
      checks++;
      const identity = sessions.get(headers.get("cookie") ?? "");
      return identity?.organizationId === organizationId ? identity : null;
    },
    recipients: async () => () => true,
    reportFailure: () => {},
  };
  const hub = createRealtimeHub(deps, { now: () => time, ...options });
  async function reserve(userId = "user", organizationId: string | null = "org", resume?: string) {
    const cookie = `${userId}-${organizationId}`;
    sessions.set(
      cookie,
      testReceiver({ userId, organizationId, actorId: organizationId && `${userId}-actor` }),
    );
    const connection = await hub.reserve(new Headers({ cookie }), organizationId, false, resume);
    if (!connection) throw new Error("Reservation rejected");
    const events: RealtimeMessage[] = [];
    const closed: number[] = [];
    return {
      cookie,
      connection,
      events,
      closed,
      /** The cursor a client would resume from: the last one it received. */
      get cursor() {
        for (const event of events.toReversed())
          if (event.type !== "presence" && event.cursor) return event.cursor;
        return undefined;
      },
      get ready() {
        const ready = events.at(0);
        return ready?.type === "ready" ? ready : undefined;
      },
      open: () =>
        hub.open(connection, {
          send: (data) => {
            events.push(realtimeMessage.parse(JSON.parse(data)));
            return data.length;
          },
          close: (code) => {
            closed.push(code);
          },
          terminate: () => {},
          ping: () => {},
          bufferedAmount: () => 0,
        }),
      get replay(): RealtimeReplay | undefined {
        const ready = events.at(0);
        return ready?.type === "ready" ? ready.replay : undefined;
      },
      get live() {
        return events.slice(1);
      },
    };
  }
  async function connect(userId?: string, organizationId?: string | null, resume?: string) {
    const peer = await reserve(userId, organizationId, resume);
    await peer.open();
    return peer;
  }
  function change(
    audience: Change["audience"] = realtimeKeys.organization("org"),
    domain: Change["domain"] = "tasks",
  ): Change {
    return { id: crypto.randomUUID(), audience, domain };
  }
  return {
    hub,
    deps,
    sessions,
    reserve,
    connect,
    change,
    advance(ms: number) {
      time += ms;
    },
    get checks() {
      return checks;
    },
  };
}

const ids = (replay: RealtimeReplay | undefined) => replay?.changes.map((change) => change.id);

test("changes published while a connection waits for ready arrive in ready, once and in order", async () => {
  const f = fixture();
  const peer = await f.reserve();
  const first = f.change();
  const second = f.change(realtimeKeys.conversation("shared"), "messaging");
  await f.hub.publish(first);
  f.advance(5);
  await f.hub.publish(second);
  await peer.open();
  expect(peer.events).toHaveLength(1);
  expect(ids(peer.replay)).toEqual([first.id, second.id]);
  expect(peer.replay?.changes).toMatchObject([
    { domain: "tasks", organizationId: "org", ageMs: 5 },
    { domain: "messaging", conversationId: "shared", ageMs: 0 },
  ]);
  const later = f.change();
  await f.hub.publish(later);
  expect(peer.live.map((event) => event.type === "change" && event.id)).toEqual([later.id]);
  await f.hub.stop();
});

test("a change from before the connection is replayed only to the audiences that receive it live", async () => {
  const f = fixture();
  f.advance(400);
  const tasks = f.change(realtimeKeys.organization("org-a"));
  await f.hub.publish(tasks);
  f.advance(2_000);
  const member = await f.connect("member", "org-a");
  const outsider = await f.connect("outsider", "org-b");
  expect(member.replay).toEqual({
    coveredMs: 2_400,
    changes: [expect.objectContaining({ id: tasks.id, organizationId: "org-a", ageMs: 2_000 })],
  });
  expect(outsider.replay).toEqual({ coveredMs: 2_400, changes: [] });
  await f.hub.stop();
});

test("notification replay keeps actor changes in their workspace and replays attention only to the account owner", async () => {
  const f = fixture();
  f.advance(1);
  const notification = f.change(realtimeKeys.actor("org-a", "owner-actor"), "notifications");
  const attention = { id: crypto.randomUUID(), ...attentionHint("owner", "org-a") };
  await f.hub.publish(notification, attention);
  const source = await f.connect("owner", "org-a");
  const otherWorkspace = await f.connect("owner", "org-b");
  const account = await f.connect("owner", null);
  const otherPerson = await f.connect("other", "org-a");
  expect(ids(source.replay)).toEqual([notification.id, attention.id]);
  for (const [viewer, organizationId] of [
    [otherWorkspace, "org-b"],
    [account, null],
  ] as const) {
    expect(ids(viewer.replay)).toEqual([attention.id]);
    expect(viewer.replay?.changes[0]).toMatchObject({
      domain: "attention",
      organizationId,
      workOrganizationId: "org-a",
    });
  }
  expect(ids(otherPerson.replay)).toEqual([]);
  await f.hub.stop();
});

test("changes arriving during replay authorization are replayed once before live delivery", async () => {
  const f = fixture();
  const peer = await f.reserve();
  const first = f.change();
  const second = f.change();
  const gate = Promise.withResolvers<void>();
  const resolving = Promise.withResolvers<void>();
  f.deps.recipients = async () => {
    resolving.resolve();
    await gate.promise;
    return () => true;
  };
  await f.hub.publish(first);
  const opening = peer.open();
  await resolving.promise;
  await f.hub.publish(second);
  gate.resolve();
  await opening;
  expect(peer.events).toHaveLength(1);
  expect(ids(peer.replay)).toEqual([first.id, second.id]);
  const later = f.change();
  await f.hub.publish(later);
  expect(peer.live.map((event) => event.type === "change" && event.id)).toEqual([later.id]);
  await f.hub.stop();
});

test("changes that keep arriving exhaust replay rounds and ready covers nothing", async () => {
  const f = fixture();
  await f.hub.publish(f.change());
  let rounds = 0;
  f.deps.recipients = async () => {
    if (++rounds <= 5) await f.hub.publish(f.change());
    return () => true;
  };
  const peer = await f.connect();
  expect(rounds).toBe(5);
  expect(peer.replay).toEqual({ coveredMs: 0, changes: [] });
  expect(peer.events).toHaveLength(1);
  const later = f.change();
  await f.hub.publish(later);
  expect(peer.live.map((event) => event.type === "change" && event.id)).toEqual([later.id]);
  await f.hub.stop();
});

test("replay checks access when it runs, so a viewer who lost access receives nothing", async () => {
  const f = fixture();
  let allowed = true;
  f.deps.recipients = async () => (identity) => allowed || identity.userId !== "viewer";
  await f.hub.publish(f.change(realtimeKeys.conversation("private"), "messaging"));
  allowed = false;
  const viewer = await f.connect("viewer");
  const member = await f.connect("member");
  expect(viewer.replay?.changes).toEqual([]);
  expect(member.replay?.changes).toHaveLength(1);
  await f.hub.stop();
});

test("an organization change after the session check rechecks the session before ready", async () => {
  const f = fixture();
  const revoked = await f.reserve("revoked");
  const kept = await f.reserve("kept");
  f.advance(1);
  await f.hub.publish(f.change(realtimeKeys.organization("org"), "organization"));
  f.sessions.delete(revoked.cookie);
  const checks = f.checks;
  await revoked.open();
  await kept.open();
  expect(revoked.events).toEqual([]);
  expect(revoked.closed).toEqual([1008]);
  expect(kept.replay?.changes).toMatchObject([{ domain: "organization" }]);
  expect(f.checks - checks).toBe(2);
  await f.hub.stop();
});

test("an organization change the session check already saw needs no second check", async () => {
  const f = fixture();
  await f.hub.publish(f.change(realtimeKeys.organization("org"), "organization"));
  f.advance(1);
  const checks = f.checks;
  const viewer = await f.connect();
  expect(f.checks - checks).toBe(1);
  expect(viewer.replay?.changes).toMatchObject([{ domain: "organization" }]);
  await f.hub.stop();
});

test("an access change arriving during authentication forces a new session check before ready", async () => {
  const f = fixture();
  const gate = Promise.withResolvers<void>();
  const authenticating = Promise.withResolvers<void>();
  const authenticate = f.deps.authenticate.bind(f.deps);
  let first = true;
  f.deps.authenticate = async (headers, organizationId) => {
    const identity = await authenticate(headers, organizationId);
    if (first) {
      first = false;
      authenticating.resolve();
      await gate.promise;
    }
    return identity;
  };
  const pending = f.reserve();
  await authenticating.promise;
  f.advance(1);
  await f.hub.publish(f.change(realtimeKeys.user("user"), "access"));
  f.sessions.delete("user-org");
  gate.resolve();
  const peer = await pending;
  await peer.open();
  expect(f.checks).toBe(2);
  expect(peer.events).toEqual([]);
  expect(peer.closed).toEqual([1008]);
  expect(f.hub.size).toBe(0);
  await f.hub.stop();
});

test("the history keeps the replay window only", async () => {
  const f = fixture({ replayMs: 1_000 });
  f.advance(5_000);
  await f.hub.publish(f.change());
  f.advance(1_001);
  const viewer = await f.connect();
  expect(viewer.replay).toEqual({ coveredMs: 1_000, changes: [] });
  await f.hub.stop();
});

test("a full history covers only the time after the change it dropped", async () => {
  const f = fixture({ historyLimit: 2 });
  const published: Change[] = [];
  for (let index = 0; index < 3; index++) {
    f.advance(10);
    published.push(f.change());
    await f.hub.publish(published.at(-1)!);
  }
  f.advance(10);
  const viewer = await f.connect();
  expect(viewer.replay?.coveredMs).toBe(30);
  expect(ids(viewer.replay)).toEqual(published.slice(1).map((change) => change.id));
  await f.hub.stop();
});

test("a replay too large for one message keeps the newest changes and covers only them", async () => {
  const size = JSON.stringify({
    version: 1,
    type: "change",
    id: crypto.randomUUID(),
    organizationId: "org",
    domain: "tasks",
    ageMs: 10,
  }).length;
  const f = fixture({ replayBytes: size * 2 + 1 });
  const published: Change[] = [];
  for (let index = 0; index < 3; index++) {
    f.advance(10);
    published.push(f.change());
    await f.hub.publish(published.at(-1)!);
  }
  f.advance(10);
  const viewer = await f.connect();
  expect(ids(viewer.replay)).toEqual(published.slice(1).map((change) => change.id));
  expect(viewer.replay?.coveredMs).toBe(30);
  await f.hub.stop();
});

test("after fan-out recovers, replay covers only the time since, so earlier reads are read again", async () => {
  const f = fixture();
  await f.hub.publish(f.change());
  f.hub.setAvailable(false);
  f.advance(5_000);
  f.hub.setAvailable(true);
  f.advance(300);
  f.hub.setAvailable(true);
  const viewer = await f.connect();
  expect(viewer.replay).toEqual({ coveredMs: 300, changes: [] });
  await f.hub.stop();
});

/** A heartbeat brings the connection's cursor up to date, as it does every 15 s. */
async function heartbeat(
  f: ReturnType<typeof fixture>,
  peer: { connection: Parameters<ReturnType<typeof fixture>["hub"]["pong"]>[0] },
) {
  await f.hub.tick(Date.now() + 60_000);
  f.hub.pong(peer.connection);
}

test("a client that resumes from its last cursor and missed nothing gets an empty resumed ready", async () => {
  const f = fixture();
  const first = await f.connect();
  await f.hub.publish(f.change());
  await heartbeat(f, first);
  expect(first.cursor).toMatch(/:1$/);
  f.hub.close(first.connection);
  const second = await f.connect("user", "org", first.cursor);
  expect(second.ready).toMatchObject({ resumed: true, replay: { changes: [] } });
  await f.hub.stop();
});

test("a resumed ready replays the changes for the person published while they were away, in order", async () => {
  const f = fixture();
  const first = await f.connect();
  await heartbeat(f, first);
  f.hub.close(first.connection);
  const missed = [f.change(), f.change(realtimeKeys.conversation("shared"), "messaging")];
  await f.hub.publish(missed[0]!);
  await f.hub.publish(f.change(realtimeKeys.organization("other-org")));
  f.advance(20_000);
  await f.hub.publish(missed[1]!);
  const second = await f.connect("user", "org", first.cursor);
  expect(second.ready?.resumed).toBe(true);
  expect(ids(second.replay)).toEqual(missed.map((change) => change.id));
  await f.hub.stop();
});

test("a resumed replay checks access when it runs, as live delivery does", async () => {
  const f = fixture();
  let allowed = true;
  f.deps.recipients = async () => () => allowed;
  const first = await f.connect();
  await heartbeat(f, first);
  f.hub.close(first.connection);
  await f.hub.publish(f.change(realtimeKeys.conversation("private"), "messaging"));
  allowed = false;
  const second = await f.connect("user", "org", first.cursor);
  expect(second.ready).toMatchObject({ resumed: true, replay: { changes: [] } });
  await f.hub.stop();
});

test("a cursor from another instance, from before a fan-out outage, or older than the history resumes nothing", async () => {
  const f = fixture({ historyLimit: 2 });
  const first = await f.connect();
  await heartbeat(f, first);
  const cursor = first.cursor!;
  f.hub.close(first.connection);
  const elsewhere = fixture();
  const other = await elsewhere.connect("user", "org", cursor);
  expect(other.ready?.resumed).toBeUndefined();
  await elsewhere.hub.stop();
  for (let index = 0; index < 3; index++) await f.hub.publish(f.change());
  const late = await f.connect("user", "org", cursor);
  expect(late.ready?.resumed).toBeUndefined();
  const recent = late.cursor!;
  f.hub.close(late.connection);
  f.hub.setAvailable(false);
  f.hub.setAvailable(true);
  const afterOutage = await f.connect("user", "org", recent);
  expect(afterOutage.ready?.resumed).toBeUndefined();
  await f.hub.stop();
});

test("a cursor expires with the resume window", async () => {
  const f = fixture({ resumeMs: 60_000 });
  const first = await f.connect();
  await heartbeat(f, first);
  f.hub.close(first.connection);
  await f.hub.publish(f.change());
  f.advance(61_000);
  await f.hub.publish(f.change());
  const second = await f.connect("user", "org", first.cursor);
  expect(second.ready?.resumed).toBeUndefined();
  await f.hub.stop();
});

test("a batch still being checked holds the cursor back, so a later batch sent first cannot pass it", async () => {
  const f = fixture();
  const peer = await f.connect();
  const slow = Promise.withResolvers<() => boolean>();
  const slowAudience = realtimeKeys.conversation("slow");
  f.deps.recipients = (audience) =>
    JSON.stringify(audience) === JSON.stringify(slowAudience)
      ? slow.promise
      : Promise.resolve(() => true);
  const pending = f.hub.publish(f.change(slowAudience, "messaging"));
  await f.hub.publish(f.change());
  expect(peer.live).toMatchObject([{ type: "change", domain: "tasks" }]);
  expect(peer.cursor).toMatch(/:0$/);
  slow.resolve(() => true);
  await pending;
  await heartbeat(f, peer);
  expect(peer.cursor).toMatch(/:2$/);
  await f.hub.stop();
});
