import type { PreviewCapture } from "@substrate/contracts/interfaces";

import { runLegacyImport } from "./legacy.ts";
import { superviseDeviceChild } from "./owned-process.ts";
import { createPreviewBridge } from "./preview-bridge.ts";
import { privateDirectory } from "./private-storage.ts";
import type { DeviceOwner, LocalRuntime, SupervisorPorts } from "./supervisor.ts";
import { recordDetachedChild, stopDetachedChildren } from "./windows-detached.ts";
import { verifyWindowsDeviceService } from "./windows-service.ts";
import { Data, Effect, Schedule } from "effect";
import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { lstat, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

class LocalDeviceError extends Data.TaggedError("LocalDeviceError")<{ cause: unknown }> {}
const run = promisify(execFile);

export function createDeviceProcess(
  options: {
    packaged: boolean;
    resourcesPath: string;
    userData: string;
    capturePreview?: PreviewCapture;
  },
  directory: (owner: DeviceOwner) => string,
  discover: (owner: DeviceOwner) => Promise<LocalRuntime | null>,
): Pick<SupervisorPorts, "start" | "service"> & {
  command(
    owner: DeviceOwner,
    args: string[],
    decrypt?: (ciphertext: Buffer) => string,
  ): Promise<string>;
} {
  const root = fileURLToPath(new URL("../../../../", import.meta.url));
  const executable = options.packaged
    ? join(
        options.resourcesPath,
        "agent-device",
        `substrate-device${process.platform === "win32" ? ".exe" : ""}`,
      )
    : "bun";
  const prefix = options.packaged
    ? []
    : [join(root, "apps", "agent-device", "src", "cli", "main.ts")];
  const command = async (
    owner: DeviceOwner,
    args: string[],
    decrypt?: (ciphertext: Buffer) => string,
  ) => {
    const argv = [...prefix, ...args, "--data-dir", directory(owner)];
    if (decrypt) return runLegacyImport(executable, argv, decrypt);
    const { stdout } = await run(executable, argv, {
      windowsHide: true,
      timeout: 30_000,
      maxBuffer: 1024 * 1024,
    });
    return stdout.trim();
  };
  const serviceOwnerPath = join(options.userData, "local-device-service.json");
  return {
    command,
    start: async (owner) => {
      const path = join(directory(owner), "bootstrap-token");
      await privateDirectory(directory(owner));
      const bootstrapToken = randomBytes(32).toString("base64url");
      await writeFile(path, bootstrapToken, { mode: 0o600 });
      const preview = options.capturePreview
        ? await createPreviewBridge(options.capturePreview)
        : undefined;
      const child = spawn(
        executable,
        [
          ...prefix,
          "serve",
          "--data-dir",
          directory(owner),
          "--api-url",
          owner.platformOrigin,
          "--host",
          "127.0.0.1",
          "--port",
          "0",
          "--local-bootstrap-file",
          path,
        ],
        {
          windowsHide: true,
          stdio: "ignore",
          detached: true,
          env: {
            ...process.env,
            SUBSTRATE_PREVIEW_CALLBACK_URL: preview?.url,
            SUBSTRATE_PREVIEW_CALLBACK_TOKEN: preview?.token,
          },
        },
      );
      return superviseDeviceChild(child, {
        discover: () => discover(owner),
        bootstrapToken,
        recordDetach:
          options.packaged && process.platform === "win32"
            ? (runtime) => recordDetachedChild(directory(owner), child.pid, runtime)
            : undefined,
        closePreview: async () => {
          await preview?.close();
        },
      });
    },
    service: async (owner, action) => {
      if (action === "prepare-update" && process.platform !== "win32") return;
      if (!options.packaged)
        throw new Error("Background persistence requires the installed desktop app.");
      const recorded = await readFile(serviceOwnerPath, "utf8").catch((error) => {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
        throw error;
      });
      if (action === "prepare-update") {
        await stopDetachedChildren(join(options.userData, "devices"));
        if (recorded === null) return;
        const validDataDirectory =
          relative(join(options.userData, "devices"), dirname(recorded)) === "" &&
          /^[a-f0-9]{64}$/.test(relative(join(options.userData, "devices"), recorded));
        if (
          (await lstat(serviceOwnerPath)).isSymbolicLink() ||
          (await lstat(recorded)).isSymbolicLink() ||
          !validDataDirectory
        )
          throw new Error("The background service has invalid shell ownership.");
        const verified = await verifyWindowsDeviceService({
          executable,
          dataDir: recorded,
          apiUrl: owner?.platformOrigin,
          bootstrapFile: join(recorded, "bootstrap-token"),
        });
        await run(
          executable,
          [
            ...prefix,
            "service",
            "uninstall",
            "--data-dir",
            recorded,
            "--api-url",
            verified.apiUrl,
            "--executable",
            executable,
            "--local-bootstrap-file",
            join(recorded, "bootstrap-token"),
          ],
          { windowsHide: true, timeout: 30_000, maxBuffer: 1024 * 1024 },
        );
        await rm(serviceOwnerPath, { force: true });
        return;
      }
      if (!owner) throw new Error("A verified owner is required for service changes.");
      if (recorded !== null && recorded !== directory(owner))
        throw new Error("Another account owns this background device.");
      if (recorded === null) {
        if (action === "uninstall") return;
        const existing = await command(owner, ["service", "status"]).then(
          () => true,
          () => false,
        );
        if (existing) throw new Error("An external device service is already installed.");
      }
      await command(owner, [
        "service",
        action,
        "--api-url",
        owner.platformOrigin,
        "--executable",
        executable,
        "--local-bootstrap-file",
        join(directory(owner), "bootstrap-token"),
      ]);
      if (action === "install")
        await writeFile(serviceOwnerPath, directory(owner), { mode: 0o600 });
      else await rm(serviceOwnerPath, { force: true });
      if (action === "install")
        await Effect.runPromise(
          Effect.tryPromise({
            try: async () => {
              if (!(await discover(owner))) throw new Error("Background device is starting.");
            },
            catch: (cause) => new LocalDeviceError({ cause }),
          }).pipe(Effect.retry(Schedule.spaced("200 millis")), Effect.timeout("20 seconds")),
        );
    },
  };
}
