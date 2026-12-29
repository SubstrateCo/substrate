import {
  localDeviceMode,
  type LocalDeviceStatus,
} from "@substrate/contracts/desktop/local-device-ipc";
import { deviceCredentialOutput } from "@substrate/contracts/device-api/devices";
import { harnessKinds } from "@substrate/contracts/harness-runtime";
import type { PreviewCapture } from "@substrate/contracts/interfaces";

import { legacyAccountDirectory, readLegacyInstallation } from "./legacy.ts";
import { readRuntimeManifest } from "./manifest.ts";
import { privateDirectory, verifyWindowsAccess } from "./private-storage.ts";
import { createDeviceProcess } from "./process.ts";
import { createDeviceSupervisor, type DeviceOwner, type LocalIdentity } from "./supervisor.ts";
import { safeStorage } from "electron";
import { createHash } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { homedir, hostname } from "node:os";
import { basename, join } from "node:path";
import { z } from "zod";

const preferences = z.object({ mode: localDeviceMode, backgroundPersistence: z.boolean() });
const identityOutput = z.object({
  installationId: z.uuid(),
  publicKeyThumbprint: z.string(),
  deviceId: z.uuid().nullable(),
  userId: z.string().nullable(),
  platformOrigin: z.url().nullable(),
});
const ownerSession = z.object({
  user: z.object({ id: z.string(), emailVerified: z.literal(true) }),
});

export function nativeDeviceSupervisor(options: {
  userData: string;
  packaged: boolean;
  resourcesPath: string;
  rendererURL: string;
  backend: string;
  capturePreview?: PreviewCapture;
  fetchAPI(url: string, init: RequestInit): Promise<Response>;
  changed(status: LocalDeviceStatus): void;
  onInstallation(installationId: string): void;
}) {
  const directory = (owner: DeviceOwner) =>
    join(
      options.userData,
      "devices",
      createHash("sha256")
        .update(JSON.stringify([owner.platformOrigin, owner.userId]))
        .digest("hex"),
    );
  const discover = async (owner: DeviceOwner) => {
    for (const path of [
      join(directory(owner), "runtime.json"),
      join(homedir(), ".substrate", "agent-device", "runtime.json"),
    ]) {
      const runtime = await readRuntimeManifest(path, owner, verifyWindowsAccess, fetch, (id) =>
        options.onInstallation(id),
      );
      if (runtime) return runtime;
    }
    return null;
  };
  const deviceProcess = createDeviceProcess(options, directory, discover);
  const prepare = async (owner: DeviceOwner): Promise<LocalIdentity> => {
    const identity = identityOutput.parse(
      JSON.parse(await deviceProcess.command(owner, ["local-bootstrap"])),
    );
    if (identity.userId === owner.userId && identity.platformOrigin === owner.platformOrigin)
      options.onInstallation(identity.installationId);
    return identity;
  };
  const settingsPath = join(options.userData, "local-device.json");
  return createDeviceSupervisor({
    settings: async () => {
      try {
        return preferences.parse(JSON.parse(await readFile(settingsPath, "utf8")));
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT")
          return { mode: "bundled_local", backgroundPersistence: true };
        throw error;
      }
    },
    saveSettings: async (value) => {
      await writeFile(settingsPath, JSON.stringify(value), { mode: 0o600 });
    },
    owner: async () => {
      const response = await options.fetchAPI(
        new URL("/api/auth/get-session?disableCookieCache=true", options.backend).href,
        { method: "GET", redirect: "error" },
      );
      if (!response.ok) return null;
      const session = ownerSession.safeParse(await response.json());
      if (!session.success) return null;
      const organizations = await options.fetchAPI(
        new URL("/api/auth/organization/list", options.backend).href,
        { method: "GET", redirect: "error" },
      );
      if (!organizations.ok) return null;
      return {
        userId: session.data.user.id,
        platformOrigin: new URL(options.backend).origin,
        organizationIds: z
          .array(z.object({ id: z.string() }))
          .parse(await organizations.json())
          .map((org) => org.id),
      };
    },
    legacyInstallationId: () => readLegacyInstallation(options.userData),
    discover,
    prepare,
    pair: async (owner, identity, adoptInstallationId) => {
      const legacy = await legacyAccountDirectory(options.userData, basename(directory(owner)));
      let adoptAgentsFromDeviceId: string | undefined;
      if (adoptInstallationId) {
        // Legacy catalog marks the current installation server-side; never infer identity from a UUID.
        const response = await options.fetchAPI(
          new URL("/api/v1/agents/devices", options.backend).href,
          { method: "GET", redirect: "error" },
        );
        if (!response.ok) throw new Error("Could not find this device's agents.");
        const devices = z
          .object({
            success: z.literal(true),
            data: z.array(z.object({ id: z.uuid(), current: z.boolean() })),
          })
          .parse(await response.json()).data;
        adoptAgentsFromDeviceId = devices.find((device) => device.current)?.id;
      }
      const response = await options.fetchAPI(
        new URL("/api/v1/devices/local-pair", options.backend).href,
        {
          method: "POST",
          redirect: "error",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            ...identity,
            deviceId: undefined,
            userId: undefined,
            platformOrigin: undefined,
            protocolVersion: 1,
            runtimeVersion: "0.1.0",
            name: hostname(),
            platform: process.platform,
            deviceKind: "desktop_bundled",
            capabilities: {
              harnesses: [...harnessKinds],
              interfacePreview: !!options.capturePreview,
              filesystemBrowse: true,
            },
            organizationIds: owner.organizationIds,
            adoptAgentsFromDeviceId,
          }),
        },
      );
      if (!response.ok) throw new Error("Could not pair this device.");
      const credentials = z
        .object({ success: z.literal(true), data: deviceCredentialOutput })
        .parse(await response.json()).data;
      if (credentials.userId !== owner.userId) throw new Error("The signed-in account changed.");
      const path = join(directory(owner), `pairing-${crypto.randomUUID()}.json`);
      await privateDirectory(directory(owner));
      try {
        await writeFile(
          path,
          JSON.stringify({
            platformOrigin: owner.platformOrigin,
            clientOrigins: [options.rendererURL],
            legacyAccountDirectory: legacy,
            userId: owner.userId,
            credentials,
          }),
          { mode: 0o600, flag: "wx" },
        );
        await deviceProcess.command(
          owner,
          ["local-bootstrap", "--pairing-file", path],
          legacy ? decryptLegacySecret : undefined,
        );
        options.onInstallation(identity.installationId);
      } finally {
        await rm(path, { force: true });
      }
    },
    start: (owner) => deviceProcess.start(owner),
    service: (owner, action) => deviceProcess.service(owner, action),
    changed: (status) => options.changed(status),
  });
}

function decryptLegacySecret(ciphertext: Buffer) {
  if (
    !safeStorage.isEncryptionAvailable() ||
    (process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text")
  )
    throw new Error("Unlock secure storage to migrate this account.");
  return safeStorage.decryptString(ciphertext);
}
