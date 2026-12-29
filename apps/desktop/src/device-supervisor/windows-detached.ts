import { runtimeManifest } from "./manifest.ts";
import { verifyWindowsAccess } from "./private-storage.ts";
import type { LocalRuntime } from "./supervisor.ts";
import { createHash } from "node:crypto";
import { lstat, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";

const marker = "desktop-detached.sha256";
const digest = (manifest: string) => createHash("sha256").update(manifest).digest("hex");

// The post-detach manifest includes the random per-launch bootstrap token, PID and endpoint.
// Remember only its digest, never another copy of the token.
export async function recordDetachedChild(
  directory: string,
  pid: number | undefined,
  runtime: LocalRuntime,
) {
  const text = await readFile(join(directory, "runtime.json"), "utf8");
  const child = runtimeManifest.parse(JSON.parse(text));
  const sameLaunch =
    child.pid === pid && child.url === runtime.endpoint && child.deviceId === runtime.deviceId;
  if (!sameLaunch || !runtime.bootstrapToken || child.bootstrapToken !== runtime.bootstrapToken)
    throw new Error("Cannot verify detached device ownership.");
  const path = join(directory, marker);
  await rm(path, { force: true });
  await writeFile(path, digest(text), { flag: "wx", mode: 0o600 });
}

function running(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ESRCH") return false;
    throw error;
  }
}

async function metadata(path: string) {
  return lstat(path).catch((error) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  });
}

async function stopDetachedChild(directory: string) {
  const path = join(directory, marker);
  const manifest = join(directory, "runtime.json");
  if (!(await metadata(path))?.isFile() || !(await metadata(manifest))?.isFile()) return;
  await Promise.all([directory, path, manifest].map(verifyWindowsAccess));
  const text = await readFile(manifest, "utf8");
  if (digest(text) !== (await readFile(path, "utf8"))) return;
  const child = runtimeManifest.parse(JSON.parse(text));
  const endpoint = new URL(child.url);
  const loopback =
    endpoint.protocol === "http:" &&
    endpoint.hostname === "127.0.0.1" &&
    endpoint.origin === child.url;
  if (!child.bootstrapToken || !loopback || !running(child.pid)) return;
  const response = await fetch(`${child.url}/v1/local/shutdown`, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(3000),
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token: child.bootstrapToken }),
  });
  if (!response.ok) throw new Error("The detached device refused shutdown.");
  const until = Date.now() + 5000;
  while (running(child.pid)) {
    if (Date.now() >= until) throw new Error("The detached device is still running.");
    await setTimeout(100);
  }
  await rm(path, { force: true });
}

export async function stopDetachedChildren(devices: string) {
  if (!(await metadata(devices))?.isDirectory()) return;
  for (const entry of await readdir(devices, { withFileTypes: true })) {
    if (entry.isDirectory() && /^[a-f0-9]{64}$/.test(entry.name))
      await stopDetachedChild(join(devices, entry.name));
  }
}
