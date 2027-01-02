import { HarnessError } from "../errors.ts";
import { runtimeLimits } from "../limits.ts";
import { nativeCall } from "../native.ts";
import { Effect } from "effect";
import { spawn } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import type { EventEmitter } from "node:events";
import { constants } from "node:fs";
import { access, realpath, stat } from "node:fs/promises";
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

const existingFile = Effect.fnUntraced(
  function* (candidate: string, windows: boolean) {
    const info = yield* nativeCall(() => stat(candidate));
    if (!info.isFile()) return undefined;
    if (!windows) yield* nativeCall(() => access(candidate, constants.X_OK));
    return yield* nativeCall(() => realpath(candidate));
  },
  Effect.catch(() => Effect.succeed(undefined)),
);

export const findCommands = Effect.fnUntraced(function* (
  name: string,
  path: string,
  options: { platform?: NodeJS.Platform; pathext?: string } = {},
) {
  const windows = (options.platform ?? process.platform) === "win32";
  const extensions = windows ? windowsCommandExtensions(options.pathext) : [""];
  const found: string[] = [];
  for (const directory of path.split(windows ? ";" : delimiter)) {
    const folder = directory.trim().replace(/^"+|"+$/g, "");
    if (!folder) continue;
    for (const extension of extensions) {
      const resolved = yield* existingFile(join(folder, name + extension), windows);
      if (!resolved) continue;
      if (windows && !extensions.includes(extname(resolved).toLowerCase())) continue;
      if (!found.includes(resolved)) found.push(resolved);
    }
  }
  return found;
});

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

const ownedProcessGroups = new WeakMap<NativeProcess, number>();

export function launch(
  executable: string,
  args: string[],
  cwd: string,
  env?: NodeJS.ProcessEnv,
  options: { ownedProcessGroup?: boolean } = {},
): NativeProcess {
  const detached = process.platform !== "win32" && options.ownedProcessGroup === true;
  // SAFETY: spawn with stdio:pipe returns all three streams, and native ChildProcess implements the listed EventEmitter methods.
  const child = spawn(executable, args, {
    cwd,
    env: overrideEnvironment(process.env, env),
    shell: false,
    windowsHide: true,
    stdio: "pipe",
    detached,
  }) as NativeProcess;
  // Only detached POSIX launches create a group whose id is the spawned PID.
  if (detached && child.pid) ownedProcessGroups.set(child, child.pid);
  return child;
}

const exitWithin = (child: NativeProcess, ms: number) =>
  Effect.callback<boolean>((resume) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resume(Effect.succeed(true));
      return;
    }
    const exited = () => resume(Effect.succeed(true));
    child.once("exit", exited);
    return Effect.sync(() => child.off("exit", exited));
  }).pipe(Effect.timeoutOrElse({ duration: ms, orElse: () => Effect.succeed(false) }));

function signalProcessGroup(pid: number, signal: NodeJS.Signals | 0): boolean {
  try {
    process.kill(-pid, signal);
    return true;
  } catch (error) {
    // SAFETY: process.kill throws a native system error with a Node errno code.
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
    throw error;
  }
}

const groupExitWithin = Effect.fnUntraced(
  function* (pid: number, _ms: number) {
    while (signalProcessGroup(pid, 0)) yield* Effect.sleep(10);
    return true;
  },
  (effect, _pid, ms) =>
    effect.pipe(Effect.timeoutOrElse({ duration: ms, orElse: () => Effect.succeed(false) })),
);

/** Bounds both graceful and forced shutdown, including descendants of owned POSIX groups. */
export const stopProcess = Effect.fn("harness.stopProcess")(function* (
  child: NativeProcess,
  graceMs: number = stopTimeoutMs,
) {
  const group = ownedProcessGroups.get(child);
  if (group !== undefined) {
    try {
      if (signalProcessGroup(group, "SIGTERM") && !(yield* groupExitWithin(group, graceMs))) {
        signalProcessGroup(group, "SIGKILL");
        yield* groupExitWithin(group, graceMs);
      }
      yield* exitWithin(child, graceMs);
    } finally {
      ownedProcessGroups.delete(child);
    }
    return;
  }
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (!child.pid) {
    child.kill();
    return;
  }
  if (process.platform !== "win32") {
    child.kill("SIGTERM");
    if (yield* exitWithin(child, graceMs)) return;
    child.kill("SIGKILL");
    yield* exitWithin(child, graceMs);
    return;
  }
  // Native Windows launchers (including Scoop .exe shims) can own a second process.
  // Terminate only the subtree rooted at the process this host spawned.
  const taskkill = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe");
  const killer = launch(taskkill, ["/PID", String(child.pid), "/T", "/F"], process.cwd());
  killer.stdout.resume();
  killer.stderr.resume();
  const killed = yield* Effect.callback<boolean>((resume) => {
    const finish = (killed: boolean) =>
      resume(Effect.succeed(killed).pipe(Effect.ensuring(cleanup)));
    const error = () => finish(false);
    const exited = (code: number | null) => finish(code === 0);
    const cleanup = Effect.sync(() => {
      if (killer.exitCode === null && killer.signalCode === null) killer.kill();
      killer.off("error", error);
      killer.off("exit", exited);
    });
    killer.once("error", error);
    killer.once("exit", exited);
    return cleanup;
  }).pipe(Effect.timeoutOrElse({ duration: stopTimeoutMs, orElse: () => Effect.succeed(false) }));
  // taskkill failed, timed out or did not start: terminate at least the direct child.
  if (!killed) child.kill();
  yield* exitWithin(child, graceMs);
}, Effect.uninterruptible);

export const binaryVersion = Effect.fn("harness.binaryVersion")(function* (
  executable: string,
  options: { launch?: typeof launch; timeoutMs?: number } = {},
) {
  yield* Effect.yieldNow;
  const ignoreError = () => {};
  const child = yield* Effect.acquireRelease(
    Effect.try({
      try: () => {
        const child = (options.launch ?? launch)(executable, ["--version"], process.cwd());
        child.on("error", ignoreError);
        return child;
      },
      catch: (cause) =>
        new HarnessError("process-spawn", "Cannot launch native harness.", { cause }),
    }),
    (child) =>
      stopProcess(child).pipe(Effect.ensuring(Effect.sync(() => child.off("error", ignoreError)))),
  );
  return yield* Effect.callback<string, HarnessError>((resume) => {
    let output = "";
    const finish = (result: Effect.Effect<string, HarnessError>) =>
      resume(result.pipe(Effect.ensuring(cleanup)));
    const data = (chunk: Buffer) => {
      output = (output + chunk.toString()).slice(0, versionOutputMaxCharacters);
    };
    const error = (cause: Error) =>
      finish(
        Effect.fail(new HarnessError("process-spawn", "Cannot launch native harness.", { cause })),
      );
    const close = (code: number | null) =>
      finish(
        code === 0
          ? Effect.succeed(output.trim())
          : Effect.fail(
              new HarnessError("process-exit", `Native harness exited with code ${code}.`),
            ),
      );
    const cleanup = Effect.sync(() => {
      child.stdout.off("data", data);
      child.off("error", error);
      child.off("close", close);
    });
    child.stdout.on("data", data);
    child.stderr.resume();
    child.once("error", error);
    child.once("close", close);
    return cleanup;
  }).pipe(
    Effect.timeoutOrElse({
      duration: options.timeoutMs ?? versionTimeoutMs,
      orElse: () =>
        Effect.fail(new HarnessError("process-timeout", "Version inspection timed out.")),
    }),
  );
}, Effect.scoped);
