import { createDeviceProcess } from "./process.ts";
import { afterEach, test } from "bun:test";
import { doesNotMatch, doesNotReject, equal, rejects } from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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

test("a failed service query leaves the existing bootstrap token and ownership untouched", async () => {
  const { owner, device, userData } = await fixture();
  const directory = join(userData, "owner");
  const token = join(directory, "bootstrap-token");
  await mkdir(directory);
  await writeFile(token, "foreign");
  await rejects(device.service(owner, "install"));
  equal(await readFile(token, "utf8"), "foreign");
  await rejects(readFile(join(userData, "local-device-service.json")), { code: "ENOENT" });
});

test("a failed bundled fallback preserves the registered service's shutdown token", async () => {
  const { device, owner, userData } = await fixture();
  const directory = join(userData, "owner");
  const token = join(directory, "bootstrap-token");
  const serviceToken = "s".repeat(43);
  await mkdir(directory);
  await writeFile(join(userData, "local-device-service.json"), directory);
  await writeFile(token, serviceToken);
  const child = await device.start(owner);
  await rejects(child.runtime);
  equal(await readFile(token, "utf8"), serviceToken);
});

for (const action of ["install", "uninstall"] as const) {
  test(`a matching ownership record alone cannot authorize service ${action} when verification fails`, async () => {
    const { device, owner, userData } = await fixture();
    const directory = join(userData, "owner");
    const record = join(userData, "local-device-service.json");
    const token = join(directory, "bootstrap-token");
    await mkdir(directory);
    await writeFile(record, directory);
    await writeFile(token, "s".repeat(43));
    await rejects(device.service(owner, action), (error) => {
      if (!(error instanceof Error)) return false;
      const args = "spawnargs" in error && Array.isArray(error.spawnargs) ? error.spawnargs : [];
      doesNotMatch(`${error.message} ${args.join(" ")}`, /\bservice (?:install|uninstall)\b/);
      return true;
    });
    equal(await readFile(token, "utf8"), "s".repeat(43));
    equal(await readFile(record, "utf8"), directory);
  });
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
