import { privateDirectory } from "./private-storage.ts";
import { recordDetachedChild, stopDetachedChildren } from "./windows-detached.ts";
import { expect, test } from "bun:test";
import { rejects, throws } from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test.skipIf(process.platform !== "win32")(
  "update drains only the exact detached launch, even when a replacement uses the same endpoint",
  async () => {
    const devices = await mkdtemp(join(tmpdir(), "detached-test-"));
    const directory = join(devices, "a".repeat(64));
    const path = join(directory, "runtime.json");
    const child = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"]);
    const token = crypto.randomUUID();
    let requests = 0;
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        requests++;
        if (
          new URL(request.url).pathname !== "/v1/local/shutdown" ||
          (await request.json()).token !== token
        )
          return new Response(null, { status: 401 });
        child.kill();
        return Response.json({ stopped: true });
      },
    });
    try {
      await privateDirectory(directory);
      const manifest = {
        userId: "owner",
        platformOrigin: "https://api.example",
        url: server.url.origin,
        pid: child.pid,
        bootstrapToken: token,
        deviceId: crypto.randomUUID(),
        installationId: crypto.randomUUID(),
        protocolVersion: 1,
        runtimeVersion: "test",
        name: "Local",
        platform: "win32",
        deviceKind: "desktop_bundled",
        ready: true,
        capabilities: { harnesses: [], filesystemBrowse: true, interfacePreview: false },
      };
      const runtime = {
        deviceId: manifest.deviceId,
        endpoint: manifest.url,
        bootstrapToken: token,
      };
      await writeFile(path, JSON.stringify(manifest));
      await rejects(recordDetachedChild(directory, process.pid, runtime), /ownership/);
      await recordDetachedChild(directory, child.pid, runtime);
      await writeFile(path, JSON.stringify({ ...manifest, bootstrapToken: crypto.randomUUID() }));
      await stopDetachedChildren(devices);
      expect(requests).toBe(0);
      await writeFile(path, JSON.stringify(manifest));
      await stopDetachedChildren(devices);
      expect(requests).toBe(1);
      throws(() => process.kill(child.pid, 0), { code: "ESRCH" });
    } finally {
      child.kill();
      await child.exited;
      await server.stop(true);
      await rm(devices, { recursive: true, force: true });
    }
  },
  15000,
);
