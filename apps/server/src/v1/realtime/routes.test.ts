import {
  apiProtocol,
  compatibilityFailure,
  compatibilityPolicy,
} from "@substrate/contracts/compatibility";
import type { PresenceClientMessage } from "@substrate/contracts/presence";
import { realtimeKeys } from "@substrate/contracts/realtime";
import type { RealtimeMessage } from "@substrate/contracts/realtime";
import { realtimeMessage } from "@substrate/contracts/realtime";

import { createApp } from "../../app";
import { appFixture } from "../../test-support";
import { createRealtimeHub } from "./hub";
import type { Change, HubDependencies } from "./hub";
import { createRealtimeRoutes } from "./routes";
import { testReceiver } from "./test-support";
import type { WebSocketOptions } from "bun";
import { afterEach, expect, spyOn, test } from "bun:test";

const trustedOrigin = "https://desktop.substrate.local";
// SAFETY: Tests run on Bun, whose native constructor accepts WebSocketOptions.
// lib.dom shadows that runtime overload; preserve its existing overloads too.
const BunWebSocket = globalThis.WebSocket as typeof globalThis.WebSocket & {
  new (url: string, options: WebSocketOptions): WebSocket;
};
const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

function fixture(
  options: Parameters<typeof createRealtimeHub>[1] = {},
  presence?: HubDependencies["presence"],
) {
  let active = true;
  const hub = createRealtimeHub(
    {
      presence,
      authenticate: async (headers, organizationId) =>
        active && headers.get("cookie") === "session=test"
          ? testReceiver({ userId: "user", organizationId, actorId: organizationId && "actor" })
          : null,
      recipients: async (audience) => () => audience[1] !== "forbidden-conversation",
      reportFailure: () => {
        throw new Error("Unexpected dispatch failure");
      },
    },
    options,
  );
  const realtime = createRealtimeRoutes(hub, [trustedOrigin, "http://localhost:3000"]);
  const http = createApp({ ...appFixture(), realtime });
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    websocket: realtime.websocket,
    fetch: http.fetch,
  });
  cleanup.push(async () => {
    await hub.stop();
    void server.stop(true);
  });
  function connect(query = "?organizationId=org") {
    const url = new URL(`/api/v1/realtime${query}`, server.url);
    url.searchParams.set("apiProtocol", String(apiProtocol));
    const socket = new BunWebSocket(url.toString().replace("http:", "ws:"), {
      headers: { Origin: trustedOrigin, Cookie: "session=test" },
    });
    cleanup.push(() => socket.close());
    const messages: RealtimeMessage[] = [];
    const pending: ((event: RealtimeMessage) => void)[] = [];
    socket.addEventListener("message", (event) => {
      const message = realtimeMessage.parse(JSON.parse(String(event.data)));
      const resolve = pending.shift();
      if (resolve) resolve(message);
      else messages.push(message);
    });
    const closed = new Promise<CloseEvent>((resolve) => socket.addEventListener("close", resolve));
    return {
      socket,
      closed,
      next: () =>
        messages.length
          ? Promise.resolve(messages.shift()!)
          : new Promise<RealtimeMessage>((resolve) => pending.push(resolve)),
    };
  }
  return {
    server,
    hub,
    connect,
    revoke: () => {
      active = false;
    },
  };
}

test("presence distinguishes a transport retry from an intentional disconnect", async () => {
  const closes = Promise.withResolvers<void>();
  const lost: boolean[] = [];
  const f = fixture(
    {},
    {
      open: async () => {},
      close: async (_id, disconnected) => {
        lost.push(disconnected === true);
        if (lost.length === 2) closes.resolve();
      },
      pong: async () => {},
      message: async () => {},
      receive: async () => {},
      reauthorize: async () => {},
      preferencesChanged: async () => {},
    },
  );
  for (const code of [4001, 1000]) {
    const peer = f.connect("?organizationId=org&presence=1");
    await peer.next();
    peer.socket.close(code);
    await peer.closed;
  }
  await closes.promise;
  expect(lost).toEqual([true, false]);
});

test("presence socket validates untrusted payloads before the typed presence port", async () => {
  const received = Promise.withResolvers<PresenceClientMessage>();
  let messages = 0;
  const f = fixture(
    {},
    {
      open: async () => {},
      close: async () => {},
      pong: async () => {},
      message: async (_id, message) => {
        messages++;
        received.resolve(message);
      },
      receive: async () => {},
      reauthorize: async () => {},
      preferencesChanged: async () => {},
    },
  );
  const valid = f.connect("?organizationId=org&presence=1");
  await valid.next();
  valid.socket.send(JSON.stringify({ type: "presence.activity", activity: "active" }));
  expect(await received.promise).toEqual({ type: "presence.activity", activity: "active" });
  for (const input of [
    { type: "presence.activity", activity: "active", userId: "victim" },
    { type: "presence.activity", activity: "unknown" },
    { type: "presence.watch", actorIds: Array(101).fill(crypto.randomUUID()) },
  ]) {
    const invalid = f.connect("?organizationId=org&presence=1");
    await invalid.next();
    invalid.socket.send(JSON.stringify(input));
    expect((await invalid.closed).code).toBe(1008);
  }
  expect(messages).toBe(1);
});

test("/api/v1 rejects incompatible websocket connections before reserving a slot", async () => {
  const f = fixture();
  const reserve = spyOn(f.hub, "reserve");
  for (const query of [
    "",
    "?apiProtocol=",
    "?apiProtocol=0",
    "?apiProtocol=1",
    "?apiProtocol=3",
    `?apiProtocol=${apiProtocol + 1}`,
    `?apiProtocol=0${apiProtocol}`,
    `?apiProtocol=${apiProtocol}.0`,
    "?apiProtocol=invalid",
    `?apiProtocol=${apiProtocol}&apiProtocol=${apiProtocol}`,
  ]) {
    const response = await fetch(new URL(`/api/v1/realtime${query}`, f.server.url), {
      headers: { Upgrade: "websocket", Origin: trustedOrigin, Cookie: "session=test" },
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual(compatibilityFailure());
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  }
  expect(reserve).not.toHaveBeenCalled();
  expect(f.hub.size).toBe(0);
  const supported = f.connect("?organizationId=org");
  expect(await supported.next()).toMatchObject({
    type: "ready",
    compatibility: compatibilityPolicy,
  });
  expect(reserve).toHaveBeenCalledTimes(1);
});

test("/api/v1 Bun transport upgrades, reconnects, and filters delivery", async () => {
  const f = fixture();
  const first = f.connect("?organizationId=org");
  expect(await first.next()).toMatchObject({
    version: 1,
    type: "ready",
    compatibility: compatibilityPolicy,
  });
  const denied: Change = {
    id: crypto.randomUUID(),
    domain: "messaging",
    audience: realtimeKeys.conversation("forbidden-conversation"),
  };
  const allowed: Change = {
    id: crypto.randomUUID(),
    domain: "messaging",
    audience: realtimeKeys.conversation("shared-conversation"),
  };
  await f.hub.publish(denied);
  await f.hub.publish(allowed);
  expect(await first.next()).toEqual({
    version: 1,
    type: "change",
    id: allowed.id,
    organizationId: "org",
    domain: "messaging",
    conversationId: "shared-conversation",
    cursor: expect.any(String),
  });
  first.socket.close();
  await first.closed;
  const second = f.connect("");
  expect(await second.next()).toMatchObject({ version: 1, type: "ready" });
  const profile: Change = {
    id: crypto.randomUUID(),
    domain: "profile",
    audience: realtimeKeys.user("user"),
  };
  await f.hub.publish(profile);
  expect(await second.next()).toEqual({
    version: 1,
    type: "change",
    id: profile.id,
    organizationId: null,
    domain: "profile",
    cursor: expect.any(String),
  });
  const normal = await fetch(new URL("/missing", f.server.url));
  expect(normal.status).toBe(404);
  expect(normal.headers.get("x-content-type-options")).toBe("nosniff");
});

test("/api/v1 rejects untrusted origins, unauthenticated cookies, and subscription input", async () => {
  const f = fixture();
  async function status(path: string, origin: string | null, cookie = "session=test") {
    const headers = new Headers({ Upgrade: "websocket", Cookie: cookie });
    if (origin) headers.set("Origin", origin);
    const url = new URL(path, f.server.url);
    url.searchParams.set("apiProtocol", String(apiProtocol));
    return (await fetch(url, { headers })).status;
  }
  expect(await status("/api/v1/realtime", "https://evil.example")).toBe(403);
  expect(await status("/api/v1/realtime", null)).toBe(403);
  expect(await status("/api/v1/realtime", trustedOrigin, "")).toBe(403);
  expect(await status("/api/v1/realtime?organizationId=", trustedOrigin)).toBe(400);
  expect(await status("/api/v1/realtime?room=private", trustedOrigin)).toBe(400);
  expect(await status("/api/v1/realtime?organizationId=a&organizationId=b", trustedOrigin)).toBe(
    400,
  );
  const invalid = await fetch(
    new URL(`/api/v1/realtime?room=private&apiProtocol=${apiProtocol}`, f.server.url),
    {
      headers: { Upgrade: "websocket", Cookie: "session=test", Origin: trustedOrigin },
    },
  );
  expect(await invalid.text()).toBe("");
});

test("real sockets close on unexpected client data, revocation, oversized payload, and shutdown", async () => {
  const f = fixture();
  const unexpected = f.connect();
  await unexpected.next();
  unexpected.socket.send(JSON.stringify({ subscribe: "private" }));
  expect((await unexpected.closed).code).toBe(1008);
  expect(f.hub.size).toBe(0);

  const oversized = f.connect();
  await oversized.next();
  const message = spyOn(f.hub, "message");
  oversized.socket.send(JSON.stringify({ type: "viewing", views: [] }).padEnd(8193, " "));
  await oversized.closed;
  expect(message).not.toHaveBeenCalled();
  expect(f.hub.size).toBe(0);

  const revoked = f.connect();
  await revoked.next();
  f.revoke();
  await f.hub.tick(Date.now() + 5 * 60_000);
  expect((await revoked.closed).code).toBe(1008);
  expect(f.hub.size).toBe(0);
});

test("shutdown disconnects real sockets and removes all recipients", async () => {
  const f = fixture();
  const peer = f.connect();
  await peer.next();
  await f.hub.stop();
  await peer.closed;
  expect(f.hub.size).toBe(0);
});

test("connection capacity rejects transiently, not as revoked access, and recovers when a slot opens", async () => {
  const f = fixture({ maxPerUser: 1 });
  const first = f.connect();
  await first.next();
  const response = await fetch(
    new URL(`/api/v1/realtime?organizationId=org&apiProtocol=${apiProtocol}`, f.server.url),
    {
      headers: { Upgrade: "websocket", Origin: trustedOrigin, Cookie: "session=test" },
    },
  );
  expect(response.status).toBe(503);
  first.socket.close();
  await first.closed;
  const recovered = f.connect();
  expect(await recovered.next()).toMatchObject({ version: 1, type: "ready" });
});

test("raw Bun pong callbacks keep a live peer eligible for the next heartbeat", async () => {
  const f = fixture();
  const peer = f.connect();
  await peer.next();
  const ponged = Promise.withResolvers<void>();
  const pong = f.hub.pong.bind(f.hub);
  f.hub.pong = (connection) => {
    pong(connection);
    ponged.resolve();
  };
  await f.hub.tick(1);
  // The client answers the ping automatically; wait until its pong reaches the hub.
  await ponged.promise;
  const row: Change = {
    id: crypto.randomUUID(),
    domain: "tasks",
    audience: realtimeKeys.organization("org"),
  };
  await f.hub.tick(15_001);
  await f.hub.publish(row);
  expect(f.hub.size).toBe(1);
  // Each heartbeat also sends a message the client can see.
  const heartbeats = [await peer.next(), await peer.next()];
  expect(heartbeats.map((event) => event.type)).toEqual(["heartbeat", "heartbeat"]);
  expect(await peer.next()).toMatchObject({ type: "change", id: row.id });
});

test("an unknown resume cursor still connects, without resuming", async () => {
  const f = fixture();
  const socket = f.connect("?organizationId=org&resume=not-a-cursor");
  const ready = await socket.next();
  expect(ready).toMatchObject({ version: 1, type: "ready", cursor: expect.any(String) });
  expect(ready).not.toHaveProperty("resumed");
});
