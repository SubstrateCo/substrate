import type { PreviewCapture } from "@substrate/contracts/interfaces";

import { runLegacyImport } from "./legacy.ts";
import { createPreviewBridge } from "./preview-bridge.ts";
import { privateDirectory } from "./private-storage.ts";
import type { DeviceOwner, LocalRuntime, SupervisorPorts } from "./supervisor.ts";
import { Data, Effect, Schedule } from "effect";
import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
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
      let alive = true;
      let running: LocalRuntime | undefined;
      child.once("exit", () => {
        alive = false;
        void preview?.close();
      });
      child.once("error", () => {
        alive = false;
        void preview?.close();
      });
      const stop = async () => {
        await preview?.close();
        if (!alive) return;
        const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
        const deadline = setTimeout(() => child.kill("SIGKILL"), 4000);
        try {
          if (running) {
            const response = await fetch(`${running.endpoint}/v1/local/shutdown`, {
              method: "POST",
              redirect: "error",
              signal: AbortSignal.timeout(3000),
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ token: bootstrapToken }),
            }).catch(() => null);
            if (!response?.ok) child.kill();
          } else child.kill();
          await exited;
        } finally {
          clearTimeout(deadline);
        }
      };
      try {
        const runtime = await Effect.runPromise(
          Effect.tryPromise({
            try: async () => {
              if (!alive) throw new Error("Local device stopped during startup.");
              const runtime = await discover(owner);
              if (!runtime) throw new Error("Local device is still starting.");
              return runtime;
            },
            catch: (cause) => new LocalDeviceError({ cause }),
          }).pipe(
            Effect.retry(
              Schedule.recurs(100).pipe(
                Schedule.addDelay(() => Effect.succeed("200 millis" as const)),
              ),
            ),
          ),
        );
        running = runtime;
        return {
          runtime,
          stop,
          detach: () => {
            void preview?.close();
            child.unref();
          },
          alive: () => alive,
        };
      } catch (error) {
        await stop();
        throw error;
      }
    },
    service: async (owner, action) => {
      if (!options.packaged)
        throw new Error("Background persistence requires the installed desktop app.");
      const recorded = await readFile(serviceOwnerPath, "utf8").catch((error) => {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
        throw error;
      });
      if (recorded !== null && recorded !== directory(owner))
        throw new Error("Another account owns this background device.");
      if (recorded === null) {
        if (action === "uninstall")
          throw new Error("This app does not own the background service.");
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
          }).pipe(
            Effect.retry(
              Schedule.recurs(100).pipe(
                Schedule.addDelay(() => Effect.succeed("200 millis" as const)),
              ),
            ),
          ),
        );
    },
  };
}
