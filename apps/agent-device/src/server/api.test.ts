import { deviceHttpV1 } from "@substrate/contracts/device-api";

import { browseWorkspaces, validateWorkspacePath } from "../runtime/workspaces.ts";
import { pairingFixture, temporaryDirectory } from "../test-support.ts";
import { createDeviceApi, type DeviceHandlers } from "./api.ts";
import { createDeviceEvents } from "./events.ts";
import { createClientSessions } from "./sessions.ts";
import { expect, test } from "bun:test";
import { mkdir, symlink } from "node:fs/promises";
import { join } from "node:path";

async function fixture() {
  const signed = pairingFixture();
  const events = createDeviceEvents();
  const sessions = createClientSessions({
    state: () => signed.state,
    active: () => true,
    consume: async () => true,
  });
  const redeemed = await sessions.redeem({
    kind: "connect-grant",
    grant: signed.issue(),
    clientPublicKeyThumbprint: signed.thumbprint,
  });
  const headers = { authorization: `Bearer ${redeemed.token}`, "content-type": "application/json" };
  const defaults: Partial<DeviceHandlers> = Object.fromEntries(
    Object.keys(deviceHttpV1).map((key) => [
      key,
      async () => {
        throw new Error("Unexpected operation");
      },
    ]),
  );
  // SAFETY: each contract operation has a throwing default before tested methods replace it.
  const handlers = {
    ...defaults,
    homedAgents: async () => [],
    workspaceBrowse: ({ path }: { path?: string }) => browseWorkspaces(path),
  } as DeviceHandlers;
  const app = createDeviceApi({
    descriptor: () => ({
      deviceId: signed.state.credentials.deviceId,
      protocolVersion: 1,
      runtimeVersion: "test",
      name: "test",
      platform: process.platform,
      deviceKind: "standalone_daemon",
      capabilities: { harnesses: [], interfacePreview: false, filesystemBrowse: true },
      ready: true,
    }),
    sessions,
    events,
    hosts: ["localhost"],
    origins: [signed.state.platformOrigin],
    handlers,
  });
  return {
    ...signed,
    app,
    headers,
    sessions,
    events,
    token: redeemed.token,
    close: () => {
      sessions.revokeAll();
      events.close();
    },
  };
}
test("Device API requires a session and exact Host/Origin, isolates organization grants, never exposes execution", async () => {
  const f = await fixture();
  try {
    expect((await f.app.request("/v1/descriptor")).status).toBe(200);
    expect(
      (await f.app.request("/v1/descriptor", { headers: { host: "rebind.attacker" } })).status,
    ).toBe(403);
    expect(
      (await f.app.request("/v1/descriptor", { headers: { origin: "https://attacker.example" } }))
        .status,
    ).toBe(403);
    expect((await f.app.request("/v1/homedAgents", { method: "POST", body: "{}" })).status).toBe(
      401,
    );
    const call = (org: string) =>
      f.app.request("/v1/homedAgents", {
        method: "POST",
        headers: f.headers,
        body: JSON.stringify({ organizationId: org }),
      });
    expect((await call("org-a")).status).toBe(200);
    expect((await call("org-b")).status).toBe(403);
    expect((await call("org-other")).status).toBe(403);
    for (const path of ["execute", "turn", "steer", "harness/execute"])
      expect(
        (await f.app.request(`/v1/${path}`, { method: "POST", headers: f.headers, body: "{}" }))
          .status,
      ).toBe(404);
    f.sessions.revoke(f.token);
    expect((await call("org-a")).status).toBe(401);
  } finally {
    f.close();
  }
});
test("SSE fans out live events only to authorized organizations and closes on revocation", async () => {
  const f = await fixture();
  try {
    const first = await f.app.request("/v1/events", { headers: f.headers });
    const second = await f.app.request("/v1/events", { headers: f.headers });
    expect(first.headers.get("Cache-Control")).toBe("no-store");
    const a = first.body!.getReader();
    const b = second.body!.getReader();
    await a.read();
    await b.read();
    const denied = {
      version: 1 as const,
      id: "denied",
      organizationId: "org-b",
      type: "resync" as const,
    };
    f.events.publish(denied);
    f.events.publish({ ...denied, id: "allowed", organizationId: "org-a" });
    for (const reader of [a, b]) {
      const text = new TextDecoder().decode((await reader.read()).value);
      expect(text).toContain("allowed");
      expect(text).not.toContain("denied");
    }
    f.sessions.revokeAll();
    expect((await a.read()).done).toBe(true);
    expect((await b.read()).done).toBe(true);
  } finally {
    f.close();
  }
});
test("workspace browsing rejects traversal and malformed paths at the HTTP boundary", async () => {
  const f = await fixture();
  const directory = await temporaryDirectory();
  try {
    await mkdir(join(directory.path, "project"));
    await mkdir(join(directory.path, ".private"));
    expect(await browseWorkspaces(directory.path)).toEqual([
      { name: "project", path: join(directory.path, "project"), directory: true },
    ]);
    for (const path of [
      "relative",
      join(directory.path, "project") + "/../",
      "\\\\server\\share",
      directory.path + "\0bad",
    ]) {
      const result = await f.app.request("/v1/workspaceBrowse", {
        method: "POST",
        headers: f.headers,
        body: JSON.stringify({ organizationId: "org-a", path }),
      });
      expect(result.status).toBe(400);
    }
    if (process.platform !== "win32") {
      await symlink(directory.path, join(directory.path, "escape"));
      expect((await browseWorkspaces(directory.path)).map((e) => e.name)).not.toContain("escape");
    }
    expect(() => validateWorkspacePath(directory.path)).not.toThrow();
  } finally {
    f.close();
    await directory.close();
  }
});
