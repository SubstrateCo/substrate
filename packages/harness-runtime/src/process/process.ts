import { HarnessError } from "../errors.ts";
import { runtimeLimits } from "../limits.ts";
import { spawn } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import type { EventEmitter } from "node:events";
import { access, realpath } from "node:fs/promises";
import { delimiter, extname, join } from "node:path";

const { stopTimeoutMs, versionTimeoutMs, versionOutputMaxCharacters } = runtimeLimits.process;

// Node 24 and Bun expose the same process events, but their ambient ChildProcess
// declarations disagree when a consumer loads both sets of types.
export type NativeProcess = ChildProcessWithoutNullStreams &
  EventEmitter<{
    error: [Error];
    exit: [number | null, NodeJS.Signals | null];
    close: [number | null, NodeJS.Signals | null];
  }>;

export function windowsCommandExtensions(pathext: string | undefined): string[] {
  const parsed = (pathext ?? "")
    .split(";")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)
    .map((entry) => (entry.startsWith(".") ? entry : `.${entry}`));
  const extensions = parsed.length > 0 ? parsed : [".com", ".exe", ".bat", ".cmd"];
  return [...new Set([...extensions, ".ps1"])];
}

export function isWindowsNative(file: string): boolean {
  return [".exe", ".com"].includes(extname(file).toLowerCase());
}

async function existingFile(candidate: string): Promise<string | undefined> {
  try {
    await access(candidate);
    return await realpath(candidate);
  } catch {
    return undefined;
  }
}

export async function findCommands(
  name: string,
  path: string,
  options: { platform?: NodeJS.Platform; pathext?: string } = {},
): Promise<string[]> {
  const windows = (options.platform ?? process.platform) === "win32";
  const extensions = windows ? windowsCommandExtensions(options.pathext) : [""];
  const found: string[] = [];
  for (const directory of path.split(windows ? ";" : delimiter)) {
    const folder = directory.trim().replace(/^"+|"+$/g, "");
    if (!folder) continue;
    for (const extension of extensions) {
      const resolved = await existingFile(join(folder, name + extension));
      if (!resolved) continue;
      if (windows && !extensions.includes(extname(resolved).toLowerCase())) continue;
      if (!found.includes(resolved)) found.push(resolved);
    }
  }
  return found;
}

/** base with overrides applied. Windows variable names ignore case, so one PATH replaces Path. */
export function overrideEnvironment(
  base: NodeJS.ProcessEnv,
  overrides: NodeJS.ProcessEnv | undefined,
  platform: NodeJS.Platform = process.platform,
): NodeJS.ProcessEnv {
  if (!overrides) return { ...base };
  const replaced =
    platform === "win32"
      ? new Set(Object.keys(overrides).map((key) => key.toLowerCase()))
      : new Set(Object.keys(overrides));
  const kept = Object.entries(base).filter(
    ([key]) => !replaced.has(platform === "win32" ? key.toLowerCase() : key),
  );
  return { ...Object.fromEntries(kept), ...overrides };
}

export function launch(
  executable: string,
  args: string[],
  cwd: string,
  env?: NodeJS.ProcessEnv,
): NativeProcess {
  // SAFETY: spawn with stdio:pipe returns all three streams, and native ChildProcess implements the listed EventEmitter methods.
  return spawn(executable, args, {
    cwd,
    env: overrideEnvironment(process.env, env),
    shell: false,
    windowsHide: true,
    stdio: "pipe",
  }) as NativeProcess;
}

/** True when the child exits within ms; false when ms passes first. */
function exitWithin(exited: Promise<void>, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ms);
    void exited.then(() => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

/**
 * Resolves once the child has exited, or once graceMs has passed after a forced kill.
 * Never rejects.
 */
export async function stopProcess(
  child: NativeProcess,
  graceMs: number = stopTimeoutMs,
): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (!child.pid) {
    child.kill();
    return;
  }
  // exitCode is set when "exit" is emitted, so a null exitCode means the listener is in time.
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  if (process.platform !== "win32") {
    child.kill("SIGTERM");
    if (await exitWithin(exited, graceMs)) return;
    child.kill("SIGKILL");
    await exitWithin(exited, graceMs);
    return;
  }
  // Native Windows launchers (including Scoop .exe shims) can own a second process.
  // Terminate only the subtree rooted at the process this host spawned.
  const taskkill = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe");
  const killer = launch(taskkill, ["/PID", String(child.pid), "/T", "/F"], process.cwd());
  killer.stdout.resume();
  killer.stderr.resume();
  const killed = await new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      killer.kill();
      resolve(false);
    }, stopTimeoutMs);
    killer.once("error", () => {
      clearTimeout(timer);
      resolve(false);
    });
    killer.once("exit", (code) => {
      clearTimeout(timer);
      resolve(code === 0);
    });
  });
  // taskkill failed, timed out or did not start: terminate at least the direct child.
  if (!killed) child.kill();
  await exitWithin(exited, graceMs);
}

export async function binaryVersion(executable: string, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  const child = launch(executable, ["--version"], process.cwd());
  return new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new HarnessError("process-timeout", "Version inspection timed out."));
    }, versionTimeoutMs);
    const abort = () => child.kill();
    signal?.addEventListener("abort", abort, { once: true });
    child.stdout.on("data", (chunk: Buffer) => {
      output = (output + chunk.toString()).slice(0, versionOutputMaxCharacters);
    });
    child.stderr.resume();
    child.once("error", (error) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      if (signal?.aborted) return reject(signal.reason);
      reject(new HarnessError("process-spawn", "Cannot launch native harness.", { cause: error }));
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      if (signal?.aborted) return reject(signal.reason);
      if (code !== 0)
        reject(new HarnessError("process-exit", `Native harness exited with code ${code}.`));
      else resolve(output.trim());
    });
  });
}
