import type { PreviewCapture } from "@substrate/contracts/interfaces";

import { runLegacyImport } from "./legacy.ts";
import { runtimeManifest } from "./manifest.ts";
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
import { homedir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual, promisify } from "node:util";

class LocalDeviceError extends Data.TaggedError("LocalDeviceError")<{ cause: unknown }> {}
const run = promisify(execFile);

async function readOptional(path: string) {
  return readFile(path, "utf8").catch((error) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  });
}

async function shutdownBootstrapArgs(dataDir: string) {
  if (process.platform === "win32") {
    const childToken = await readOptional(join(dataDir, "child-bootstrap-token"));
    const manifest = childToken && (await readOptional(join(dataDir, "runtime.json")));
    if (manifest && runtimeManifest.parse(JSON.parse(manifest)).bootstrapToken === childToken)
      return [];
  }
  return ["--local-bootstrap-file", join(dataDir, "bootstrap-token")];
}

async function verifyRecordedService(executable: string, dataDir: string, apiUrl: string) {
  const bootstrapFile = join(dataDir, "bootstrap-token");
  if (process.platform === "win32") {
    await verifyWindowsDeviceService({ executable, dataDir, apiUrl, bootstrapFile });
    return;
  }
  const args = [
    executable,
    "serve",
    "--data-dir",
    dataDir,
    "--api-url",
    apiUrl,
    "--local-bootstrap-file",
    bootstrapFile,
  ];
  const timeout = 10_000;
  const mismatch = new Error("The registered service is not this shell's device service.");
  if (process.platform === "darwin") {
    const label = "com.substrate.agent-device";
    const path = join(homedir(), "Library", "LaunchAgents", `${label}.plist`);
    if (!(await lstat(path)).isFile()) throw mismatch;
    const { stdout } = await run("launchctl", ["print", `gui/${process.getuid!()}/${label}`], {
      timeout,
    });
    const plist = await run("plutil", ["-convert", "json", "-o", "-", path], { timeout });
    const definition: { Label?: string; Program?: string; ProgramArguments?: string[] } =
      JSON.parse(plist.stdout);
    if (definition.Label !== label || !isDeepStrictEqual(definition.ProgramArguments, args))
      throw mismatch;
    if (definition.Program !== undefined && definition.Program !== executable) throw mismatch;
    const lines = stdout.split("\n");
    const paths = lines.filter((line) => line.startsWith("\tpath = "));
    const programs = lines.filter((line) => line.startsWith("\tprogram = "));
    if (!isDeepStrictEqual(paths, [`\tpath = ${path}`])) throw mismatch;
    if (!isDeepStrictEqual(programs, [`\tprogram = ${executable}`])) throw mismatch;
    const start = lines.indexOf("\targuments = {");
    if (start < 0 || start !== lines.lastIndexOf("\targuments = {")) throw mismatch;
    const end = lines.indexOf("\t}", start + 1);
    const expected = args.map((arg) => `\t\t${arg}`);
    if (end < 0 || !isDeepStrictEqual(lines.slice(start + 1, end), expected)) throw mismatch;
    return;
  } else if (process.platform === "linux") {
    const unit = "substrate-device.service";
    const path = join(homedir(), ".config", "systemd", "user", unit);
    if (!(await lstat(path)).isFile()) throw mismatch;
    const { stdout } = await run(
      "systemctl",
      ["--user", "show", "--all", "--property=FragmentPath,DropInPaths,NeedDaemonReload", unit],
      { timeout },
    );
    const fields = [`FragmentPath=${path}`, "DropInPaths=", "NeedDaemonReload=no"];
    if (!isDeepStrictEqual(stdout.trimEnd().split("\n").sort(), fields.sort())) throw mismatch;
    const quoted = args.map((arg) =>
      JSON.stringify(arg)
        .replaceAll("%", "%%")
        .replaceAll("$", () => "$$"),
    );
    const definition = await readFile(path, "utf8");
    if (/\\\r?\n/.test(definition)) throw mismatch;
    const commands = definition.split("\n").filter((line) => /^\s*Exec\w+\s*=/.test(line));
    if (!isDeepStrictEqual(commands, [`ExecStart=${quoted.join(" ")}`])) throw mismatch;
    return;
  }
  throw mismatch;
}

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
  const prepareBootstrap = async (owner: DeviceOwner, name: string, reuse = false) => {
    const path = join(directory(owner), name);
    await privateDirectory(directory(owner));
    if (reuse) {
      const existing = (await readOptional(path))?.trim();
      if (existing && existing.length >= 32) return { path, bootstrapToken: existing };
    }
    const bootstrapToken = randomBytes(32).toString("base64url");
    await writeFile(path, bootstrapToken, { mode: 0o600 });
    return { path, bootstrapToken };
  };
  return {
    command,
    start: async (owner) => {
      const { path, bootstrapToken } = await prepareBootstrap(owner, "child-bootstrap-token");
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
      const recorded = await readOptional(serviceOwnerPath);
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
            ...(await shutdownBootstrapArgs(recorded)),
          ],
          { windowsHide: true, timeout: 30_000, maxBuffer: 1024 * 1024 },
        );
        await rm(serviceOwnerPath, { force: true });
        return;
      }
      if (!owner) throw new Error("A verified owner is required for service changes.");
      if (recorded !== null && recorded !== directory(owner))
        throw new Error("Another account owns this background device.");
      if (recorded === null && action === "uninstall") return;
      if (
        recorded !== null &&
        (!(await lstat(serviceOwnerPath)).isFile() || !(await lstat(recorded)).isDirectory())
      )
        throw new Error("The background service has invalid shell ownership.");
      const presence = await command(owner, ["service", "presence"]);
      if (presence === "installed") {
        if (recorded === null) throw new Error("An external device service is already installed.");
        await verifyRecordedService(executable, recorded, owner.platformOrigin);
      } else if (presence !== "absent") {
        throw new Error("Could not determine background service presence.");
      } else if (action === "uninstall") {
        await rm(serviceOwnerPath, { force: true });
        return;
      }
      const bootstrap =
        action === "install"
          ? await prepareBootstrap(owner, "bootstrap-token", presence === "installed")
          : undefined;
      await command(owner, [
        "service",
        presence === "absent" ? "create" : action,
        "--api-url",
        owner.platformOrigin,
        "--executable",
        executable,
        ...(bootstrap
          ? ["--local-bootstrap-file", bootstrap.path]
          : await shutdownBootstrapArgs(directory(owner))),
      ]);
      if (!bootstrap) {
        await rm(serviceOwnerPath, { force: true });
        return;
      }
      await writeFile(serviceOwnerPath, directory(owner), { mode: 0o600 });
      return Effect.runPromise(
        Effect.tryPromise({
          try: async () => {
            const runtime = await discover(owner);
            if (runtime?.bootstrapToken !== bootstrap.bootstrapToken)
              throw new Error("Background device is starting.");
            return runtime;
          },
          catch: (cause) => new LocalDeviceError({ cause }),
        }).pipe(Effect.retry(Schedule.spaced("200 millis")), Effect.timeout("20 seconds")),
      );
    },
  };
}
