import { validateManifest, readRuntimeManifest } from "./manifest.ts";
import { afterEach, expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const owner = { userId: "owner", platformOrigin: "https://api.example", organizationIds: ["org"] };
const manifest = {
  userId: owner.userId,
  platformOrigin: owner.platformOrigin,
  url: "http://127.0.0.1:43121",
  pid: 42,
  bootstrapToken: "x".repeat(43),
  deviceId: "ef87ed56-a17c-41d5-9f73-b7c1f3e6d064",
  installationId: "60f631dc-1e43-449b-a615-1f0765135a96",
  protocolVersion: 1,
  runtimeVersion: "test",
  name: "Local",
  platform: "linux",
  deviceKind: "desktop_bundled",
  ready: true,
  capabilities: { harnesses: ["codex"], filesystemBrowse: true, interfacePreview: false },
};
test("discovery rejects non-loopback, credentialed, incompatible, unready and foreign manifests", () => {
  for (const patch of [
    { url: "https://remote.example" },
    { url: "http://127.0.0.1.evil.test" },
    { url: "http://user:secret@127.0.0.1:4" },
    { url: "http://127.0.0.1:4/path" },
    { userId: "another-owner" },
    { platformOrigin: "https://another-platform.example" },
    { protocolVersion: 2 },
    { ready: false },
    { bootstrapToken: "short" },
  ])
    expect(() => validateManifest({ ...manifest, ...patch }, owner)).toThrow();
  expect(validateManifest(manifest, owner).deviceId).toBe(manifest.deviceId);
});

const temporary: string[] = [];
afterEach(async () => {
  await Promise.all(temporary.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});
test("discovery verifies private storage and requires the endpoint descriptor to match", async () => {
  const directory = await mkdtemp(join(tmpdir(), "substrate-manifest-"));
  temporary.push(directory);
  await chmod(directory, 0o700);
  const path = join(directory, "runtime.json");
  await writeFile(path, JSON.stringify(manifest), { mode: 0o600 });
  const descriptor = {
    deviceId: manifest.deviceId,
    protocolVersion: 1,
    runtimeVersion: manifest.runtimeVersion,
    name: manifest.name,
    platform: manifest.platform,
    deviceKind: manifest.deviceKind,
    ready: true,
    capabilities: manifest.capabilities,
  };
  const request = Object.assign(async () => Response.json(descriptor), {
    preconnect: fetch.preconnect,
  });
  const installations: string[] = [];
  expect(
    await readRuntimeManifest(
      path,
      owner,
      async () => {},
      request,
      (id) => installations.push(id),
    ),
  ).toEqual({
    deviceId: manifest.deviceId,
    endpoint: manifest.url,
    bootstrapToken: manifest.bootstrapToken,
  });
  expect(installations).toEqual([manifest.installationId]);
  descriptor.deviceId = crypto.randomUUID();
  await rejects(readRuntimeManifest(path, owner, async () => {}, request));
  await rejects(
    readRuntimeManifest(
      path,
      owner,
      async () => {
        throw new Error("public ACL");
      },
      request,
    ),
  );
});
