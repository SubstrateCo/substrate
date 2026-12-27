import { DeviceConnectionManager } from "./connection";
import { deviceFixture } from "./test-support";
import { createDeviceTransport } from "./transport";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

test("unreachable direct route falls back to relay; exhausted routes remain offline without localhost", async () => {
  const device = deviceFixture();
  const attempted: string[] = [];
  let online = true;
  const relay = `${device.target.platformOrigin}/api/v1/devices/${device.target.deviceId}/relay`;
  const manager = new DeviceConnectionManager({
    transport: (target) =>
      createDeviceTransport({
        origin: target.endpoint,
        fetch: (request) => {
          attempted.push(request.url);
          if (!online || target.endpoint !== relay) throw new TypeError("Offline");
          const path = new URL(request.url).pathname;
          return device.app.fetch(new Request(`${device.transport.origin}${path}`, request));
        },
      }),
    connectGrant: async ({ clientPublicKeyThumbprint }) => ({
      grant: device.issue({ clientPublicKeyThumbprint }),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    }),
  });
  const target = {
    ...device.target,
    routes: [
      { kind: "direct" as const, endpoint: "https://offline.example" },
      { kind: "relay" as const, endpoint: relay },
    ],
  };
  try {
    const connection = manager.connection(target);
    expect(await connection.client.homedAgents({ organizationId: "org-a" })).toEqual([]);
    online = false;
    connection.close();
    const offline = manager.connection(target);
    await rejects(offline.client.homedAgents({ organizationId: "org-a" }));
    expect(offline.getSnapshot().status).toBe("offline");
    expect(attempted.every((url) => !/localhost|127\.0\.0\.1/.test(url))).toBe(true);
  } finally {
    manager.disconnectAll();
    device.close();
  }
});

for (const bootstrapToken of [undefined, "local-bootstrap-token".repeat(3)]) {
  test(`wrong device descriptor receives zero grants, sessions or bootstrap tokens (${!!bootstrapToken})`, async () => {
    const a = deviceFixture();
    const b = deviceFixture();
    const requests: Request[] = [];
    let grants = 0;
    const manager = new DeviceConnectionManager({
      transport: () =>
        createDeviceTransport({
          origin: b.transport.origin,
          fetch: (request) => {
            requests.push(request);
            return b.app.fetch(request);
          },
        }),
      connectGrant: async () => {
        grants++;
        throw new Error("Must not mint a grant");
      },
    });
    try {
      const connection = manager.connection({ ...a.target, bootstrapToken });
      await rejects(connection.client.homedAgents({ organizationId: "org-a" }), {
        code: "protocol",
      });
      expect(grants).toBe(0);
      expect(requests.map((request) => new URL(request.url).pathname)).toEqual(["/v1/descriptor"]);
      expect(requests[0]!.headers.get("authorization")).toBeNull();
      expect(requests[0]!.body).toBeNull();
    } finally {
      manager.disconnectAll();
      a.close();
      b.close();
    }
  });
}
