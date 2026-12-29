import { DeviceConnectionManager } from "./connection";
import { DeviceClientError } from "./errors";
import { deferred, deviceFixture } from "./test-support";
import { createDeviceTransport } from "./transport";
import { expect, test } from "bun:test";
import { Effect, Schedule, Stream } from "effect";
import { rejects } from "node:assert/strict";

test("expired sessions and server 401s obtain a fresh grant, including concurrent reads", async () => {
  let now = Date.now();
  const fixture = deviceFixture({ now: () => now });
  let grants = 0;
  const manager = new DeviceConnectionManager({
    now: () => now,
    transport: () => fixture.transport,
    connectGrant: async ({ clientPublicKeyThumbprint }) => {
      grants++;
      const issuedAt = Math.floor(now / 1000);
      return {
        grant: fixture.issue({ clientPublicKeyThumbprint, issuedAt, expiresAt: issuedAt + 60 }),
        expiresAt: new Date(now + 60_000).toISOString(),
      };
    },
  });
  try {
    const connection = manager.connection(fixture.target);
    await connection.client.homedAgents({ organizationId: "org-a" });
    expect(grants).toBe(1);
    const first = connection.activeSession?.token;
    now += 900_001;
    await Promise.all([
      connection.client.homedAgents({ organizationId: "org-a" }),
      connection.client.homedAgents({ organizationId: "org-a" }),
    ]);
    expect(grants).toBe(2);
    expect(connection.activeSession?.token).not.toBe(first);
    fixture.sessions.revokeAll();
    await connection.client.homedAgents({ organizationId: "org-a" });
    expect(grants).toBe(3);
  } finally {
    manager.disconnectAll();
    fixture.close();
  }
});

test("cancelling one waiter rejects before the shared handshake finishes for another", async () => {
  const fixture = deviceFixture();
  const entered = deferred<void>();
  const release = deferred<void>();
  let grants = 0;
  const manager = new DeviceConnectionManager({
    transport: () => fixture.transport,
    connectGrant: async ({ clientPublicKeyThumbprint }) => {
      grants++;
      entered.resolve();
      await release.promise;
      return {
        grant: fixture.issue({ clientPublicKeyThumbprint }),
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      };
    },
  });
  try {
    const { client } = manager.connection(fixture.target);
    const abort = new AbortController();
    const input = { organizationId: "org-a" };
    const cancelled = rejects(client.homedAgents(input, abort.signal), { code: "cancelled" });
    const other = client.homedAgents(input);
    await entered.promise;
    abort.abort();
    const cancelledWhileBlocked = await Promise.race([
      cancelled.then(() => true),
      new Promise<boolean>((resolve) => setImmediate(() => resolve(false))),
    ]);
    release.resolve();
    await cancelled;
    expect(await other).toEqual([]);
    expect(grants).toBe(1);
    expect(cancelledWhileBlocked).toBe(true);
  } finally {
    release.resolve();
    manager.disconnectAll();
    fixture.close();
  }
});

test("a late 401 for the old session reuses the renewal completed by another read", async () => {
  const fixture = deviceFixture();
  const held = deferred<void>();
  const release = deferred<void>();
  let grants = 0;
  let holdFirst401 = true;
  const manager = new DeviceConnectionManager({
    transport: () =>
      createDeviceTransport({
        origin: fixture.transport.origin,
        fetch: async (request) => {
          const response = await fixture.app.fetch(request);
          if (response.status === 401 && holdFirst401) {
            holdFirst401 = false;
            held.resolve();
            await release.promise;
          }
          return response;
        },
      }),
    connectGrant: async ({ clientPublicKeyThumbprint }) => {
      grants++;
      return {
        grant: fixture.issue({ clientPublicKeyThumbprint }),
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      };
    },
  });
  try {
    const connection = manager.connection(fixture.target);
    const input = { organizationId: "org-a" };
    await connection.client.homedAgents(input);
    fixture.sessions.revokeAll();
    const late = connection.client.homedAgents(input);
    await held.promise;
    await connection.client.homedAgents(input);
    const renewed = connection.activeSession?.token;
    release.resolve();
    expect(await late).toEqual([]);
    expect(grants).toBe(2);
    expect(connection.activeSession?.token).toBe(renewed);
  } finally {
    release.resolve();
    manager.disconnectAll();
    fixture.close();
  }
});

test("reconnect uses the supplied schedule and revocation aborts SSE and clears session immediately", async () => {
  const fixture = deviceFixture();
  let requests = 0;
  let eventSignal: AbortSignal | undefined;
  const opened = deferred<void>();
  const manager = new DeviceConnectionManager({
    reconnectSchedule: Schedule.recurs(1),
    transport: () =>
      createDeviceTransport({
        origin: fixture.transport.origin,
        fetch: (request) => {
          requests++;
          if (requests === 1) throw new TypeError("Offline");
          if (request.url.endsWith("/v1/events")) {
            eventSignal = request.signal;
            opened.resolve();
          }
          return fixture.app.fetch(request);
        },
      }),
    connectGrant: async ({ clientPublicKeyThumbprint }) => ({
      grant: fixture.issue({ clientPublicKeyThumbprint }),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    }),
  });
  try {
    const connection = manager.connection(fixture.target);
    const states: string[] = [];
    connection.subscribe(() => states.push(connection.getSnapshot().status));
    connection.start();
    await opened.promise;
    expect(states).toContain("offline");
    expect(connection.activeSession).toBeDefined();
    manager.revoke(fixture.target);
    expect(eventSignal?.aborted).toBe(true);
    expect(connection.activeSession).toBeUndefined();
    expect(connection.getSnapshot().status).toBe("revoked");
    expect(manager.connection(fixture.target)).toBe(connection);
    await rejects(connection.client.homedAgents({ organizationId: "org-a" }), { code: "revoked" });
    expect(requests).toBe(4);
  } finally {
    manager.disconnectAll();
    fixture.close();
  }
});

test("resync waits for authenticated SSE so reads cover commits during admission", async () => {
  const fixture = deviceFixture();
  const entered = deferred<void>();
  const release = deferred<void>();
  const resynced = deferred<string>();
  let admitted = false;
  const manager = new DeviceConnectionManager({
    transport: () =>
      createDeviceTransport({
        origin: fixture.transport.origin,
        fetch: async (request) => {
          if (!request.url.endsWith("/v1/events")) return fixture.app.fetch(request);
          entered.resolve();
          await release.promise;
          const response = await fixture.app.fetch(request);
          admitted = response.ok;
          return response;
        },
      }),
    connectGrant: async ({ clientPublicKeyThumbprint }) => ({
      grant: fixture.issue({ clientPublicKeyThumbprint }),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    }),
  });
  try {
    const connection = manager.connection(fixture.target);
    const admissions: boolean[] = [];
    connection.subscribeEvents((event) => {
      if (event.type !== "resync") return;
      admissions.push(admitted);
      resynced.resolve(event.organizationId);
    });
    connection.start();
    await entered.promise;
    expect(admissions).toEqual([]);
    release.resolve();
    expect(await resynced.promise).toBe("org-a");
    expect(admissions).toEqual([true]);
  } finally {
    manager.disconnectAll();
    release.resolve();
    fixture.close();
  }
});

test("failed SSE admission still resyncs authorized HTTP observers", async () => {
  const fixture = deviceFixture();
  const offline = deferred<void>();
  let failed = false;
  const manager = new DeviceConnectionManager({
    reconnectSchedule: Schedule.recurs(0),
    transport: () =>
      createDeviceTransport({
        origin: fixture.transport.origin,
        fetch: (request) => {
          if (!request.url.endsWith("/v1/events")) return fixture.app.fetch(request);
          failed = true;
          return new Response(null, { status: 503 });
        },
      }),
    connectGrant: async ({ clientPublicKeyThumbprint }) => ({
      grant: fixture.issue({ clientPublicKeyThumbprint }),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    }),
  });
  try {
    const connection = manager.connection(fixture.target);
    const resyncs: string[] = [];
    connection.subscribeEvents((event) => {
      if (failed && event.type === "resync") resyncs.push(event.organizationId);
    });
    connection.subscribe(() => {
      if (connection.getSnapshot().status === "offline") offline.resolve();
    });
    connection.start();
    await offline.promise;
    expect(await connection.client.homedAgents({ organizationId: "org-a" })).toEqual([]);
    expect(resyncs).toEqual(["org-a"]);
  } finally {
    manager.disconnectAll();
    fixture.close();
  }
});

test("changing a previously compared fallback endpoint replaces the connection", () => {
  const fixture = deviceFixture();
  const manager = new DeviceConnectionManager({
    connectGrant: async () => {
      throw new Error("Unexpected grant request");
    },
  });
  try {
    const routes = [
      { kind: "direct" as const, endpoint: fixture.target.endpoint },
      { kind: "direct" as const, endpoint: "https://fallback.example" },
    ];
    const connection = manager.connection({ ...fixture.target, routes });
    const next = { ...fixture.target, routes: structuredClone(routes) };
    expect(manager.connection(next)).toBe(connection);

    next.routes[1]!.endpoint = "https://replacement.example";
    const replacement = manager.connection(next);
    expect(connection.isClosed).toBe(true);
    expect(replacement.target.routes?.[1]?.endpoint).toBe("https://replacement.example");
  } finally {
    manager.disconnectAll();
    fixture.close();
  }
});

test("device A events never reach B and an offline remote B never reads A", async () => {
  const a = deviceFixture();
  const b = deviceFixture();
  const ready = deferred<void>();
  let streamReady!: () => void;
  const streaming = new Promise<void>((resolve) => {
    streamReady = resolve;
  });
  const originalStream = a.events.stream.bind(a.events);
  let eventSignal: AbortSignal | undefined;
  a.events.stream = (...args) => {
    eventSignal = args[1];
    const body = originalStream(...args);
    streamReady();
    return body;
  };
  const manager = new DeviceConnectionManager({
    transport: (target) =>
      target.deviceId === a.target.deviceId
        ? a.transport
        : createDeviceTransport({
            origin: "https://offline.example",
            fetch: () => {
              throw new TypeError("Offline");
            },
          }),
    connectGrant: async ({ clientPublicKeyThumbprint }) => ({
      grant: a.issue({ clientPublicKeyThumbprint }),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    }),
  });
  try {
    const ca = manager.connection(a.target);
    const cb = manager.connection({ ...b.target, endpoint: "https://offline.example" });
    const aEvents: string[] = [];
    const bEvents: string[] = [];
    ca.subscribeEvents((event) => {
      aEvents.push(event.id);
      if (event.id === "a-only") ready.resolve();
    });
    cb.subscribeEvents((event) => bEvents.push(event.id));
    ca.start();
    await streaming;
    a.events.publish({ version: 1, id: "a-only", type: "resync", organizationId: "org-a" });
    await ready.promise;
    await rejects(cb.client.homedAgents({ organizationId: "org-a" }), DeviceClientError);
    expect(cb.getSnapshot().status).toBe("offline");
    expect(aEvents).toContain("a-only");
    expect(bEvents).toEqual([]);
    expect(ca.getSnapshot().status).toBe("connected");
    manager.setIdentity(a.target.platformOrigin, "another-user");
    expect(eventSignal?.aborted).toBe(true);
    expect(ca.activeSession).toBeUndefined();
    expect(cb.activeSession).toBeUndefined();
    expect(ca.getSnapshot().status).toBe("disconnected");
    await rejects(Effect.runPromise(ca.ensure()), { code: "cancelled" });
  } finally {
    manager.disconnectAll();
    a.close();
    b.close();
  }
});

test("sign-out during grant redemption cannot restore a stale account session", async () => {
  const fixture = deviceFixture();
  const entered = deferred<void>();
  const release = deferred<void>();
  const manager = new DeviceConnectionManager({
    transport: () => fixture.transport,
    connectGrant: async ({ clientPublicKeyThumbprint }) => {
      entered.resolve();
      await release.promise;
      return {
        grant: fixture.issue({ clientPublicKeyThumbprint }),
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      };
    },
  });
  try {
    const connection = manager.connection(fixture.target);
    const request = connection.client.homedAgents({ organizationId: "org-a" });
    const rejection = rejects(request);
    await entered.promise;
    manager.disconnectAll();
    release.resolve();
    await rejection;
    expect(connection.activeSession).toBeUndefined();
    expect(connection.getSnapshot().status).toBe("disconnected");
  } finally {
    manager.disconnectAll();
    fixture.close();
  }
});

test("an SSE handshake renews a server-expired session before subscribing", async () => {
  const fixture = deviceFixture();
  const opened = deferred<void>();
  const originalStream = fixture.events.stream.bind(fixture.events);
  fixture.events.stream = (...args) => {
    const body = originalStream(...args);
    opened.resolve();
    return body;
  };
  let grants = 0;
  const manager = new DeviceConnectionManager({
    transport: () => fixture.transport,
    connectGrant: async ({ clientPublicKeyThumbprint }) => {
      grants++;
      return {
        grant: fixture.issue({ clientPublicKeyThumbprint }),
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      };
    },
  });
  try {
    const connection = manager.connection(fixture.target);
    await connection.client.homedAgents({ organizationId: "org-a" });
    fixture.sessions.revokeAll();
    const receiving = Effect.runPromise(
      Stream.runCollect(connection.client.events().pipe(Stream.take(1))),
    );
    await opened.promise;
    fixture.events.publish({ version: 1, id: "renewed", organizationId: "org-a", type: "resync" });
    expect((await receiving).map((event) => event.id)).toEqual(["renewed"]);
    expect(grants).toBe(2);
  } finally {
    manager.disconnectAll();
    fixture.close();
  }
});
