import { manageService, type ServiceRunner } from "./service.ts";
import { afterEach, test } from "bun:test";
import { equal, rejects } from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const homes: string[] = [];
afterEach(() =>
  Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true }))),
);

async function fixture() {
  const temporary = join(tmpdir(), "opencode");
  await mkdir(temporary, { recursive: true });
  const home = await mkdtemp(join(temporary, "service-manager-"));
  homes.push(home);
  const config = { executable: join(home, "substrate-device"), dataDir: join(home, "device") };
  return { home, config };
}

test("an inactive systemd unit remains installed while status preserves its failure", async () => {
  const { config, home } = await fixture();
  const inactive = Object.assign(new Error("inactive"), { code: 3, stdout: "Active: inactive" });
  const run = async (_file: string, args: string[]) => {
    if (args.includes("status")) throw inactive;
    return { stdout: "LoadState=loaded\nActiveState=inactive\n" };
  };
  equal(await manageService("presence", config, "linux", run, home), "installed");
  await rejects(manageService("status", config, "linux", run, home), { code: 3 });
});

test("systemd must confirm that the unit is both missing and inactive", async () => {
  const { config, home } = await fixture();
  const presence = (stdout: string) =>
    manageService("presence", config, "linux", async () => ({ stdout }), home);
  equal(await presence("LoadState=not-found\nActiveState=inactive\n"), "absent");
  await rejects(presence("LoadState=not-found\nActiveState=active\n"));
  await rejects(presence(""));
});

test("a stopped launchd job registered outside the default plist is installed", async () => {
  const { config, home } = await fixture();
  const run = async () => ({ stdout: "PID\tStatus\tLabel\n-\t0\tcom.substrate.agent-device\n" });
  equal(await manageService("presence", config, "darwin", run, home), "installed");
});

test("only a missing Windows task permits installation", async () => {
  const { config, home } = await fixture();
  const presence = (stdout: string) =>
    manageService("presence", config, "win32", async () => ({ stdout }), home);
  equal(await presence("80070002\r\n"), "absent");
  equal(await presence("installed\r\n"), "installed");
  await rejects(presence("80070005\r\n"), /80070005/);
  await rejects(presence(""));
});

test("a failed Windows scheduler connection cannot establish absence", async () => {
  const { config, home } = await fixture();
  const run = async () => {
    throw Object.assign(new Error("Scheduler unavailable"), { code: 1 });
  };
  await rejects(manageService("presence", config, "win32", run, home), /Scheduler unavailable/);
});

test("a Windows task registration conflict preserves the existing stopped task", async () => {
  const { config, home } = await fixture();
  let started = false;
  let deleted = false;
  const run: ServiceRunner = async (file, args) => {
    if (file === "powershell.exe" && args.some((arg) => arg.includes(".RegisterTask(")))
      throw new Error("Task already exists");
    if (args.includes("/Run")) started = true;
    if (args.includes("/Delete") || args.some((arg) => arg.includes(".DeleteTask(")))
      deleted = true;
    return { stdout: "" };
  };
  await rejects(manageService("create", config, "win32", run, home), /Task already exists/);
  equal(started, false);
  equal(deleted, false);
});

test("a Windows task created by this attempt is removed when its first run fails", async () => {
  const { config, home } = await fixture();
  const name = "Substrate Agent Device";
  let registered = false;
  const run: ServiceRunner = async (file, args) => {
    if (file === "powershell.exe") {
      if (args.some((arg) => arg.includes(`.RegisterTask('${name}'`))) registered = true;
      if (args.some((arg) => arg.includes(`.DeleteTask('${name}'`))) registered = false;
    }
    if (file === "schtasks.exe" && args.includes(name)) {
      if (args.includes("/Run") && registered) throw new Error("Task start failed");
      if (args.includes("/Delete")) registered = false;
    }
    return { stdout: "" };
  };
  await rejects(manageService("create", config, "win32", run, home), /Task start failed/);
  equal(registered, false);
});

test("a failed first systemd start rolls back enablement and the new unit file", async () => {
  const { config, home } = await fixture();
  const unit = "substrate-device.service";
  const path = join(home, ".config", "systemd", "user", unit);
  let enabled = false;
  const run = async (_file: string, args: string[]) => {
    if (args.includes(unit) && args.includes("enable")) {
      enabled = true;
      if (args.includes("--now")) throw new Error("Unit start failed");
    }
    if (args.includes(unit) && args.includes("start")) throw new Error("Unit start failed");
    if (args.includes(unit) && args.includes("disable")) enabled = false;
    return { stdout: "" };
  };
  await rejects(manageService("create", config, "linux", run, home), /Unit start failed/);
  equal(enabled, false);
  await rejects(readFile(path), { code: "ENOENT" });
});

test("a new systemd service cannot overwrite a definition added after the query", async () => {
  const { config, home } = await fixture();
  const path = join(home, ".config", "systemd", "user", "substrate-device.service");
  const run = async () => ({ stdout: "LoadState=not-found\nActiveState=inactive\n" });
  equal(await manageService("presence", config, "linux", run, home), "absent");
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, "foreign");
  await rejects(manageService("create", config, "linux", run, home), { code: "EEXIST" });
  equal(await readFile(path, "utf8"), "foreign");
  equal(await manageService("presence", config, "linux", run, home), "installed");
});
