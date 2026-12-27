import type { HarnessKind, HarnessMissingCode } from "@substrate/contracts/harness-runtime";

import { HarnessError } from "../../errors.ts";
import { nativeCall, type NativeLifecycleError } from "../../native.ts";
import { binaryVersion, findCommands, isWindowsNative } from "../../process/process.ts";
import { searchPath } from "../../process/shell-path.ts";
import type { AcpLaunch } from "../api.ts";
import { acpManifest, type AcpManifestEntry } from "./manifest.ts";
import { followNpmShim } from "./npm-shim.ts";
import { Effect } from "effect";
import { readFile, realpath } from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, dirname, resolve } from "node:path";
import { z } from "zod";

export interface DetectEnvironment {
  env: Record<string, string | undefined>;
  platform: NodeJS.Platform;
  arch: string;
  searchPath: typeof searchPath;
  execPath: string;
  resolvePackage(name: string): string | undefined;
  /** A standalone host can dispatch adapter scripts through its own executable. */
  adapterArgs?(script: string): string[];
}

const require = createRequire(import.meta.url);

export const createDetectionEnvironment = (
  overrides: Partial<DetectEnvironment> = {},
): DetectEnvironment => ({
  env: process.env,
  platform: process.platform,
  arch: process.arch,
  searchPath,
  execPath: process.execPath,
  resolvePackage: (name) => {
    try {
      return require.resolve(`${name}/package.json`);
    } catch {
      return undefined;
    }
  },
  ...overrides,
});

/** The agent's CLI: the native agent itself, or the CLI its adapter drives. */
interface DetectedCli {
  command: string;
  version: string;
}

export type AgentDetection =
  | { harness: HarnessKind; launch: AcpLaunch; cli: DetectedCli }
  | {
      harness: HarnessKind;
      launch?: undefined;
      code: HarnessMissingCode;
      reason: string;
      /** Set when the CLI runs but cannot be used, as when it is too old. */
      cli?: DetectedCli;
    };

type Missing = { code: HarnessMissingCode; reason: string; cli?: DetectedCli };

const versionPattern = /(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?/;

export function parseVersion(text: string): string | undefined {
  return versionPattern.exec(text)?.[0];
}

export function compareVersions(a: string, b: string): number {
  const left = versionPattern.exec(a);
  const right = versionPattern.exec(b);
  if (!left || !right) throw new Error("Cannot compare versions without x.y.z.");
  for (let index = 1; index <= 3; index++) {
    const difference = Number(left[index]) - Number(right[index]);
    if (difference !== 0) return difference;
  }
  if (left[4] === right[4]) return 0;
  if (!left[4]) return 1;
  if (!right[4]) return -1;
  return comparePrerelease(left[4].slice(1).split("."), right[4].slice(1).split("."));
}

/** Semver pre-release precedence: numbers compare numerically and sort below words. */
function comparePrerelease(left: string[], right: string[]): number {
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    const a = left[index]!;
    const b = right[index]!;
    if (a === b) continue;
    const numeric = [/^\d+$/.test(a), /^\d+$/.test(b)];
    if (numeric[0] && numeric[1] && BigInt(a) !== BigInt(b)) return BigInt(a) < BigInt(b) ? -1 : 1;
    if (numeric[0] !== numeric[1]) return numeric[0] ? -1 : 1;
    return a < b ? -1 : 1;
  }
  return left.length - right.length;
}

const packageManifestSchema = z
  .string()
  .transform((text, context) => {
    try {
      return JSON.parse(text);
    } catch {
      context.addIssue({ code: "custom", message: "package.json is not JSON." });
      return z.NEVER;
    }
  })
  .pipe(
    z.object({
      bin: z.union([
        z.string().transform(
          (path) =>
            (_name: string): string | undefined =>
              path,
        ),
        z.record(z.string(), z.string()).transform(
          (paths) =>
            (name: string): string | undefined =>
              paths[name],
        ),
      ]),
    }),
  );

const locateCli = Effect.fnUntraced(function* (
  name: string,
  path: string,
  environment: DetectEnvironment,
): Effect.fn.Return<{ command: string } | Missing> {
  const { platform } = environment;
  let missing: Missing = { code: "not-installed", reason: `${name} is not on PATH.` };
  for (const match of yield* findCommands(name, path, {
    platform,
    pathext: environment.env.PATHEXT,
  })) {
    if (platform !== "win32" || isWindowsNative(match)) return { command: match };
    const command = yield* followNpmShim(name, match, environment.arch);
    if (command) return { command };
    missing = {
      code: "launcher-script",
      reason: `${name} on PATH is the launcher script ${basename(match)}, and no native ${name}.exe was found in its package. Install the native ${name} CLI.`,
    };
  }
  return missing;
});

const detectCli = Effect.fnUntraced(function* (
  entry: AcpManifestEntry,
  path: string,
  environment: DetectEnvironment,
): Effect.fn.Return<DetectedCli | Missing, NativeLifecycleError> {
  const name = entry.locate.cli;
  const located = yield* locateCli(name, path, environment);
  if ("reason" in located) return located;
  const { command } = located;
  const output = yield* binaryVersion(command).pipe(Effect.catch(() => Effect.succeed(undefined)));
  if (output === undefined) {
    return { code: "broken", reason: `${name} --version failed.` };
  }
  const version = parseVersion(output);
  if (!version) return { code: "broken", reason: `${name} reported no version.` };
  if (entry.minVersion && compareVersions(version, entry.minVersion) < 0)
    return {
      code: "below-minimum",
      reason: `${name} ${version} is older than ${entry.minVersion}.`,
      cli: { command, version },
    };
  return { command, version };
});

const adapterScript = Effect.fnUntraced(function* (
  locate: AcpManifestEntry["locate"] & { kind: "adapter" },
  environment: DetectEnvironment,
) {
  const manifestPath = environment.resolvePackage(locate.package);
  if (!manifestPath) return undefined;
  const manifest = packageManifestSchema.safeParse(
    yield* nativeCall(() => readFile(manifestPath, "utf8")),
  );
  const bin = manifest.data?.bin(locate.bin);
  if (!bin) return undefined;
  return yield* nativeCall(() => realpath(resolve(dirname(manifestPath), bin))).pipe(
    Effect.catch(() => Effect.succeed(undefined)),
  );
});

export const inspectAgent = Effect.fn("harness.detect")(function* (
  harness: HarnessKind,
  environment: DetectEnvironment = createDetectionEnvironment(),
): Effect.fn.Return<AgentDetection, NativeLifecycleError> {
  const entry: AcpManifestEntry = acpManifest[harness];
  const path = yield* environment.searchPath();
  const cli = yield* detectCli(entry, path, environment);
  if ("reason" in cli) return { harness, ...cli };
  const { locate } = entry;
  if (locate.kind === "native")
    return {
      harness,
      cli,
      launch: {
        harness,
        command: cli.command,
        args: [...locate.args],
        env: { ...entry.env, PATH: path },
        version: cli.version,
      },
    };
  const script = yield* adapterScript(locate, environment);
  if (!script)
    return {
      harness,
      code: "adapter-missing",
      reason: `The bundled ${locate.package} adapter is missing.`,
      cli,
    };
  return {
    harness,
    cli,
    launch: {
      harness,
      command: environment.execPath,
      args: environment.adapterArgs?.(script) ?? [script],
      env: { ...entry.env, PATH: path, ELECTRON_RUN_AS_NODE: "1", [locate.cliEnv]: cli.command },
      version: cli.version,
    },
  };
});

export const requireAgent = Effect.fnUntraced(function* (
  harness: HarnessKind,
  environment?: DetectEnvironment,
) {
  const detection = yield* inspectAgent(harness, environment);
  if (detection.launch) return detection.launch;
  return yield* Effect.fail(
    new HarnessError(
      "binary-not-found",
      `The ${harness} agent was not detected: ${detection.reason} Install its CLI and sign in with it.`,
    ),
  );
});
