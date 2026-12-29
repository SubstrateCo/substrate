import { createDeviceProcess } from "./process.ts";
import { afterEach, test } from "bun:test";
import { doesNotReject, rejects } from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directories: string[] = [];
afterEach(() =>
  Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true }))),
);

async function fixture() {
  const temporary = join(tmpdir(), "opencode");
  await mkdir(temporary, { recursive: true });
  const userData = await mkdtemp(join(temporary, "device-service-"));
  directories.push(userData);
  const owner = { userId: "owner", platformOrigin: "https://api.example", organizationIds: [] };
  const device = createDeviceProcess(
    { packaged: true, resourcesPath: join(userData, "no-executables"), userData },
    () => join(userData, "owner"),
    async () => null,
  );
  return { owner, device, userData };
}

test("disabling fallback persistence does not invoke an unowned OS service", async () => {
  const { device, owner } = await fixture();
  // No executable exists: an attempted service command would reject instead of succeeding.
  await doesNotReject(device.service(owner, "uninstall"));
});

test("preparing an update never invokes an unowned OS service", async () => {
  const { device, owner } = await fixture();
  await doesNotReject(device.service(owner, "prepare-update"));
  await doesNotReject(device.service(null, "prepare-update"));
});

test("service control cannot use another account's ownership record", async () => {
  const { device, owner, userData } = await fixture();
  await writeFile(join(userData, "local-device-service.json"), join(userData, "other-owner"));
  await rejects(device.service(owner, "uninstall"), /Another account owns this background device/);
});
