import { DeviceClient, type DeviceSession } from "./client";
import { generateClientIdentity } from "./identity";
import { decodeDeviceEvents } from "./sse";
import { deviceFixture } from "./test-support";
import { createDeviceTransport } from "./transport";
import { expect, test } from "bun:test";
import { Effect, Stream } from "effect";
import { rejects } from "node:assert/strict";

test("WebCrypto identity redeems a signed grant and reads HTTP and authenticated SSE from the Hono router", async () => {
  const fixture = deviceFixture();
  try {
    const identity = await Effect.runPromise(generateClientIdentity());
    expect(identity.keyPair.privateKey.extractable).toBe(false);
    expect(identity.clientPublicKeyThumbprint).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const canonical = JSON.stringify({ crv: "Ed25519", kty: "OKP", x: identity.publicKey.x });
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
    expect(identity.clientPublicKeyThumbprint).toBe(Buffer.from(digest).toString("base64url"));
    const requests: Request[] = [];
    const inits: RequestInit[] = [];
    const transport = createDeviceTransport({
      origin: fixture.transport.origin,
      fetch: (request, init) => {
        requests.push(request);
        inits.push(init);
        return fixture.app.fetch(request);
      },
    });
    let session: DeviceSession | undefined;
    const client = new DeviceClient(transport, () => session);
    expect((await client.descriptor()).deviceId).toBe(fixture.target.deviceId);
    session = await client.redeem({
      kind: "connect-grant",
      grant: fixture.issue({ clientPublicKeyThumbprint: identity.clientPublicKeyThumbprint }),
      clientPublicKeyThumbprint: identity.clientPublicKeyThumbprint,
    });
    expect(await client.homedAgents({ organizationId: "org-a" })).toEqual([]);
    await rejects(client.homedAgents({ organizationId: "org-b" }), { code: "forbidden" });
    // Observe the router's stream opening before publishing, without timer-based sleeps.
    const originalStream = fixture.events.stream.bind(fixture.events);
    let opened!: () => void;
    const opening = new Promise<void>((resolve) => {
      opened = resolve;
    });
    fixture.events.stream = (...args) => {
      const body = originalStream(...args);
      opened();
      return body;
    };
    const result = Effect.runPromise(Stream.runCollect(client.events().pipe(Stream.take(1))));
    await opening;
    fixture.events.publish({ version: 1, id: "a", organizationId: "org-a", type: "resync" });
    expect(await result).toEqual([
      { version: 1, id: "a", organizationId: "org-a", type: "resync" },
    ]);
    const streamRequest = requests.find((request) => request.url.endsWith("/v1/events"))!;
    expect(streamRequest.headers.get("Authorization")).toBe(`Bearer ${session.token}`);
    expect(inits.at(-1)?.credentials).toBe("omit");
    expect(new URL(streamRequest.url).search).toBe("");
    expect(streamRequest.signal.aborted).toBe(true);
  } finally {
    fixture.close();
  }
});

test("Electron can redeem its local bootstrap token without platform credentials", async () => {
  const fixture = deviceFixture();
  try {
    const client = new DeviceClient(fixture.transport);
    const result = await client.redeem({
      kind: "local-bootstrap",
      token: "local-bootstrap-token".repeat(3),
      clientPublicKeyThumbprint: "a".repeat(43),
    });
    expect(fixture.sessions.authenticate(`Bearer ${result.token}`)?.deviceId).toBe(
      fixture.target.deviceId,
    );
  } finally {
    fixture.close();
  }
});

test("SSE decoding handles fragmented UTF-8, comments, CRLF, and multiline data", async () => {
  const text =
    ': hello\r\ndata: {"version":1,"id":"café",\r\ndata: "organizationId":"org-a","type":"resync"}\r\n\r\n';
  const bytes = new TextEncoder().encode(text);
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
      controller.close();
    },
  });
  const result = [];
  for await (const event of decodeDeviceEvents(stream)) result.push(event);
  expect(result).toEqual([{ version: 1, id: "café", organizationId: "org-a", type: "resync" }]);
});

test("remote skill packages and reset operations use the scoped Hono API and reject invalid sources", async () => {
  const calls: string[] = [];
  const packages = {
    skills: [],
    updates: {
      frequency: "manual" as const,
      lastAttemptAt: null,
      lastSuccessAt: null,
      error: null,
    },
  };
  const fixture = deviceFixture({
    handlers: {
      harnessSkillPackages: async ({ organizationId }) => {
        calls.push(organizationId);
        return packages;
      },
      harnessSkillPreview: async ({ source }) => ({ source, skills: [] }),
      harnessSkillInstallPackage: async () => {
        calls.push("install");
        return {};
      },
      harnessSkillRemovePackage: async () => {
        calls.push("remove");
        return {};
      },
      harnessSkillUpdatePackages: async () => {
        calls.push("update");
        return {};
      },
      harnessSkillUpdateFrequency: async ({ frequency }) => {
        calls.push(frequency);
        return {};
      },
      harnessResetDefaults: async () => {
        calls.push("reset");
        return {};
      },
      mcpSave: async ({ discoverAuth }) => {
        if (discoverAuth) calls.push("discover");
        return { credentialsRequired: "bearer" };
      },
    },
  });
  try {
    let session: DeviceSession | undefined;
    const client = new DeviceClient(fixture.transport, () => session);
    session = await client.redeem({
      kind: "connect-grant",
      grant: fixture.issue(),
      clientPublicKeyThumbprint: fixture.thumbprint,
    });
    const scope = { organizationId: "org-a", agentId: crypto.randomUUID() };
    expect(await client.harnessSkillPackages(scope)).toEqual(packages);
    expect(await client.harnessSkillPreview({ ...scope, source: "owner/skills" })).toEqual({
      source: "owner/skills",
      skills: [],
    });
    await client.harnessSkillInstallPackage({ ...scope, source: "owner/skills", name: "review" });
    await client.harnessSkillRemovePackage({ ...scope, name: "review" });
    await client.harnessSkillUpdatePackages(scope);
    await client.harnessSkillUpdateFrequency({ ...scope, frequency: "weekly" });
    await client.harnessResetDefaults(scope);
    expect(
      await client.mcpSave({
        organizationId: scope.organizationId,
        discoverAuth: true,
        connection: {
          id: "provider",
          name: "Provider",
          transport: "http",
          url: "https://provider.example",
          auth: { type: "none" },
        },
      }),
    ).toEqual({ credentialsRequired: "bearer" });
    await rejects(client.harnessSkillPackages({ ...scope, organizationId: "org-b" }), {
      code: "forbidden",
    });
    await rejects(client.harnessSkillPreview({ ...scope, source: "../secret" }), {
      code: "protocol",
    });
    expect(calls).toEqual(["org-a", "install", "remove", "update", "weekly", "reset", "discover"]);
  } finally {
    fixture.close();
  }
});

test("direct transport allows cleartext only on loopback endpoints", () => {
  for (const origin of [
    "http://localhost:1234",
    "http://127.0.0.1:1234",
    "http://[::1]:1234",
    "https://device.example",
  ])
    expect(createDeviceTransport({ origin }).origin).toBe(new URL(origin).origin);
  for (const origin of [
    "http://device.example",
    "http://192.168.1.2",
    "http://localhost.evil.example",
    "http://[::2]",
  ])
    expect(() => createDeviceTransport({ origin })).toThrow("Invalid device endpoint.");
});

test("401 retries reads once and never replays mutations", async () => {
  for (const operation of [
    "homedAgents",
    "harnessResetDefaults",
    "memoryDelete",
    "workspaceClear",
  ] as const) {
    let requests = 0;
    let refreshes = 0;
    const transport = createDeviceTransport({
      origin: "https://device.example",
      fetch: () => {
        requests++;
        return requests === 1 ? new Response(null, { status: 401 }) : Response.json([]);
      },
    });
    const client = new DeviceClient(
      transport,
      () => ({ token: "session", expiresAt: new Date(Date.now() + 60000).toISOString() }),
      undefined,
      () =>
        Effect.sync(() => {
          refreshes++;
        }),
    );
    const scope = { organizationId: "org-a" };
    if (operation === "homedAgents") {
      expect(await client.operation(operation, scope)).toEqual([]);
      expect(requests).toBe(2);
      expect(refreshes).toBe(1);
    } else {
      const input =
        operation === "memoryDelete"
          ? { ...scope, agentId: crypto.randomUUID(), id: crypto.randomUUID() }
          : { ...scope, agentId: crypto.randomUUID() };
      await rejects(client.operation(operation, input), { code: "unauthorized" });
      expect(requests).toBe(1);
      expect(refreshes).toBe(0);
    }
  }
});
