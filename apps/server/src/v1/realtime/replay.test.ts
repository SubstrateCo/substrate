import { realtimeEvent, realtimeKeys } from "@substrate/contracts/realtime";
import type { RealtimeEvent, RealtimeReplay } from "@substrate/contracts/realtime";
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
  async function reserve(userId = "user", organizationId: string | null = "org") {
    const cookie = `${userId}-${organizationId}`;
    sessions.set(
      cookie,
      testReceiver({ userId, organizationId, actorId: organizationId && `${userId}-actor` }),
    );
    const connection = await hub.reserve(new Headers({ cookie }), organizationId);
    if (!connection) throw new Error("Reservation rejected");
    const events: RealtimeEvent[] = [];
    const closed: number[] = [];
    return {
      cookie,
      events,
      closed,
      open: () =>
        hub.open(connection, {
          send: (data) => {
            events.push(realtimeEvent.parse(JSON.parse(data)));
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
  async function connect(userId?: string, organizationId?: string | null) {
    const peer = await reserve(userId, organizationId);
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
  f.hub.stop();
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
  f.hub.stop();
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
  f.hub.stop();
});

test("an access change after the session check rechecks the session before ready", async () => {
  const f = fixture();
  const revoked = await f.reserve("revoked");
  const kept = await f.reserve("kept");
  f.advance(1);
  await f.hub.publish(f.change(realtimeKeys.organization("org"), "access"));
  f.sessions.delete(revoked.cookie);
  const checks = f.checks;
  await revoked.open();
  await kept.open();
  expect(revoked.events).toEqual([]);
  expect(revoked.closed).toEqual([1008]);
  expect(kept.replay?.changes).toMatchObject([{ domain: "access" }]);
  expect(f.checks - checks).toBe(2);
  f.hub.stop();
});

test("an access change the session check already saw needs no second check", async () => {
  const f = fixture();
  await f.hub.publish(f.change(realtimeKeys.organization("org"), "access"));
  f.advance(1);
  const checks = f.checks;
  const viewer = await f.connect();
  expect(f.checks - checks).toBe(1);
  expect(viewer.replay?.changes).toMatchObject([{ domain: "access" }]);
  f.hub.stop();
});

test("the history keeps the replay window only", async () => {
  const f = fixture({ replayMs: 1_000 });
  f.advance(5_000);
  await f.hub.publish(f.change());
  f.advance(1_001);
  const viewer = await f.connect();
  expect(viewer.replay).toEqual({ coveredMs: 1_000, changes: [] });
  f.hub.stop();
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
  f.hub.stop();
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
  // The dropped change arrived 30 ms before ready: only what committed after it is covered.
  expect(viewer.replay?.coveredMs).toBe(30);
  f.hub.stop();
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
  f.hub.stop();
});
