import { temporaryDirectory } from "../test-support.ts";
import { stopLocalService } from "./local-shutdown.ts";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

test("removing the desktop service drains its local daemon before Scheduled Task termination", async () => {
  const directory = await temporaryDirectory();
  const token = "private-local-bootstrap-token".repeat(2);
  const lock = join(directory.path, "daemon.lock");
  const requests: string[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      requests.push(new URL(request.url).pathname);
      expect(await request.json()).toEqual({ token });
      await rm(lock);
      return Response.json({ stopped: true });
    },
  });
  try {
    const path = join(directory.path, "bootstrap-token");
    await writeFile(path, token);
    await writeFile(lock, "locked");
    await writeFile(
      join(directory.path, "runtime.json"),
      JSON.stringify({ url: server.url.origin }),
    );
    await stopLocalService({
      executable: "device",
      dataDir: directory.path,
      localBootstrapFile: path,
    });
    expect(requests).toEqual(["/v1/local/shutdown"]);
    await writeFile(
      join(directory.path, "runtime.json"),
      JSON.stringify({ url: "https://remote.example" }),
    );
    await rejects(
      stopLocalService({ executable: "device", dataDir: directory.path, localBootstrapFile: path }),
    );
    expect(requests).toHaveLength(1);
  } finally {
    await server.stop(true);
    await directory.close();
  }
});
