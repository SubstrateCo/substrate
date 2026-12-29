import { deviceApiVersion, deviceDescriptor } from "@substrate/contracts/device-api/devices";

import type { DeviceOwner, LocalRuntime } from "./supervisor.ts";
import { lstat, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";

export const runtimeManifest = deviceDescriptor.extend({
  url: z.url(),
  pid: z.number().int().positive(),
  installationId: z.uuid(),
  userId: z.string().min(1),
  platformOrigin: z.url(),
  bootstrapToken: z.string().min(32).nullable(),
});
export type RuntimeManifest = z.infer<typeof runtimeManifest>;

// oxlint-disable-next-line deslop/no-unknown-parameters -- This parser is the boundary for untrusted OS discovery files.
export function validateManifest(value: unknown, owner: DeviceOwner): RuntimeManifest {
  const manifest = runtimeManifest.parse(value);
  const url = new URL(manifest.url);
  const loopback =
    url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  const plainOrigin = !url.username && !url.password && url.href === `${url.origin}/`;
  if (!loopback || !plainOrigin)
    throw new Error("Local device discovery requires a loopback origin.");
  if (manifest.protocolVersion !== deviceApiVersion || !manifest.ready)
    throw new Error("Incompatible local device.");
  if (manifest.userId !== owner.userId || manifest.platformOrigin !== owner.platformOrigin)
    throw new Error("Local device belongs to another account or platform.");
  return manifest;
}

export async function readRuntimeManifest(
  path: string,
  owner: DeviceOwner,
  verifyWindowsAccess: (path: string) => Promise<void>,
  request: typeof fetch = fetch,
  onInstallation?: (installationId: string) => void,
): Promise<LocalRuntime | null> {
  let value: unknown;
  try {
    for (const item of [dirname(path), path]) {
      const metadata = await lstat(item);
      if (metadata.isSymbolicLink()) throw new Error("Local device storage cannot be a symlink.");
      if (process.platform === "win32") await verifyWindowsAccess(item);
      else if (metadata.uid !== process.getuid?.() || (metadata.mode & 0o077) !== 0)
        throw new Error("Local device discovery requires private storage.");
    }
    value = JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
  const candidate = runtimeManifest.parse(value);
  // A shared per-user daemon may belong to a different Substrate account. Never expose its token.
  if (candidate.userId !== owner.userId || candidate.platformOrigin !== owner.platformOrigin)
    return null;
  const manifest = validateManifest(candidate, owner);
  const response = await request(`${manifest.url}/v1/descriptor`, {
    redirect: "error",
    signal: AbortSignal.timeout(3000),
  }).catch(() => null);
  if (!response?.ok) return null;
  const descriptor = deviceDescriptor.parse(await response.json());
  if (
    descriptor.deviceId !== manifest.deviceId ||
    descriptor.protocolVersion !== deviceApiVersion ||
    !descriptor.ready
  )
    throw new Error("Local device manifest does not match its endpoint.");
  onInstallation?.(manifest.installationId);
  return {
    deviceId: manifest.deviceId,
    endpoint: manifest.url,
    bootstrapToken: manifest.bootstrapToken,
  };
}
