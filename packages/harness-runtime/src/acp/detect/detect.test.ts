import { runLifecycle } from "../../native.ts";
import { compareVersions, inspectAgent, parseVersion, type DetectEnvironment } from "./detect.ts";
import { acpManifest } from "./manifest.ts";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { Effect } from "effect";
import { copyFile, link, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

let root: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "acp-detect-")));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function installCli(name: string) {
  const directory = join(root, "bin");
  await mkdir(directory, { recursive: true });
  const target = join(directory, process.platform === "win32" ? `${name}.exe` : name);
  await link(process.execPath, target).catch(() => copyFile(process.execPath, target));
  return { directory, command: await realpath(target) };
}

async function bundleAdapter(name: string, bin?: string) {
  const directory = join(root, "node_modules", ...name.split("/"));
  await mkdir(join(directory, "dist"), { recursive: true });
  await writeFile(
    join(directory, "package.json"),
    JSON.stringify({ name, bin: bin ? { [bin]: "dist/index.js" } : "dist/index.js" }),
  );
  await writeFile(join(directory, "dist", "index.js"), "");
  return { manifest: join(directory, "package.json"), script: join(directory, "dist", "index.js") };
}

const environment = (path: string, packages: Record<string, string> = {}): DetectEnvironment => ({
  env: {},
  platform: process.platform,
  arch: "x64",
  searchPath: () => Effect.succeed(path),
  execPath: "/runtime/electron",
  resolvePackage: (name) => packages[name],
});

async function installNpmShim(name: string, nativeSegments?: string[]) {
  const directory = join(root, "npm");
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, `${name}.cmd`), "@ECHO off\r\nnode %~dp0\\cli.js %*\r\n");
  if (!nativeSegments) return { directory, command: undefined };
  const target = join(directory, ...nativeSegments);
  await mkdir(dirname(target), { recursive: true });
  await link(process.execPath, target).catch(() => copyFile(process.execPath, target));
  return { directory, command: target };
}

const windowsOnly = test.skipIf(process.platform !== "win32");

const runtimeVersion = parseVersion(Bun.version)!;

test.each(["string", "map"])(
  "an adapter with a %s bin runs against the user's CLI",
  async (layout) => {
    const { cli, package: name, bin, cliEnv } = acpManifest.claude.locate;
    const installed = await installCli(cli);
    const adapter = await bundleAdapter(name, layout === "map" ? bin : undefined);
    expect(
      await runLifecycle(
        inspectAgent("claude", environment(installed.directory, { [name]: adapter.manifest })),
      ),
    ).toEqual({
      harness: "claude",
      cli: { command: installed.command, version: runtimeVersion },
      launch: {
        harness: "claude",
        command: "/runtime/electron",
        args: [await realpath(adapter.script)],
        env: { PATH: installed.directory, ELECTRON_RUN_AS_NODE: "1", [cliEnv]: installed.command },
        version: runtimeVersion,
      },
    });
  },
);

windowsOnly("an npm claude.cmd shim is followed to the package's native claude.exe", async () => {
  const { package: name, bin, cliEnv } = acpManifest.claude.locate;
  const shim = await installNpmShim("claude", [
    "node_modules",
    "@anthropic-ai",
    "claude-code",
    "bin",
    "claude.exe",
  ]);
  const adapter = await bundleAdapter(name, bin);
  const detection = await runLifecycle(
    inspectAgent("claude", environment(shim.directory, { [name]: adapter.manifest })),
  );
  expect(detection.launch?.env?.[cliEnv]).toBe(shim.command!);
});

windowsOnly(
  "an npm codex.cmd shim is followed to the native codex.exe in its platform package",
  async () => {
    const { package: name, bin, cliEnv } = acpManifest.codex.locate;
    const shim = await installNpmShim("codex", [
      "node_modules",
      "@openai",
      "codex",
      "node_modules",
      "@openai",
      "codex-win32-x64",
      "vendor",
      "x86_64-pc-windows-msvc",
      "bin",
      "codex.exe",
    ]);
    const adapter = await bundleAdapter(name, bin);
    const detection = await runLifecycle(
      inspectAgent("codex", environment(shim.directory, { [name]: adapter.manifest })),
    );
    expect(detection.launch?.env?.[cliEnv]).toBe(shim.command!);
  },
);

windowsOnly("a shim without a native executable in its package is not detected", async () => {
  const shim = await installNpmShim("codex");
  expect(await runLifecycle(inspectAgent("codex", environment(shim.directory)))).toEqual({
    harness: "codex",
    code: "launcher-script",
    reason:
      "codex on PATH is the launcher script codex.cmd, and no native codex.exe was found in its package. Install the native codex CLI.",
  });
});

windowsOnly("a native executable later on PATH wins over an unfollowable shim", async () => {
  const shim = await installNpmShim("opencode");
  const installed = await installCli("opencode");
  expect(
    await runLifecycle(
      inspectAgent("opencode", environment(`${shim.directory};${installed.directory}`)),
    ),
  ).toEqual({
    harness: "opencode",
    code: "below-minimum",
    reason: `opencode ${runtimeVersion} is older than ${acpManifest.opencode.minVersion}.`,
    cli: { command: installed.command, version: runtimeVersion },
  });
});

test("codex launch sets INITIAL_AGENT_MODE to workspace-write to disable auto_review Guardian", async () => {
  const { cli, package: name, bin, cliEnv } = acpManifest.codex.locate;
  const installed = await installCli(cli);
  const adapter = await bundleAdapter(name, bin);
  const detection = await runLifecycle(
    inspectAgent("codex", environment(installed.directory, { [name]: adapter.manifest })),
  );
  expect(detection.launch?.env).toEqual({
    INITIAL_AGENT_MODE: "workspace-write",
    PATH: installed.directory,
    ELECTRON_RUN_AS_NODE: "1",
    [cliEnv]: installed.command,
  });
});

test("a compiled adapter runs directly without an Electron or Node runtime", async () => {
  const { cli, package: name, bin, cliEnv } = acpManifest.codex.locate;
  const installed = await installCli(cli);
  const adapter = await bundleAdapter(name, bin);
  const executable = `dist/index${process.platform === "win32" ? ".exe" : ""}`;
  await writeFile(adapter.manifest, JSON.stringify({ bin: { [bin]: executable } }));
  await writeFile(join(dirname(adapter.manifest), executable), "");
  const detection = await runLifecycle(
    inspectAgent("codex", {
      ...environment(installed.directory, { [name]: adapter.manifest }),
      nativeLaunchers: true,
    }),
  );
  expect(detection.launch).toEqual({
    harness: "codex",
    command: await realpath(join(dirname(adapter.manifest), executable)),
    args: [],
    env: {
      INITIAL_AGENT_MODE: "workspace-write",
      PATH: installed.directory,
      [cliEnv]: installed.command,
    },
    version: runtimeVersion,
  });
});

test("without the user's CLI, an adapter harness is not detected", async () => {
  const { package: name, bin } = acpManifest.codex.locate;
  const adapter = await bundleAdapter(name, bin);
  expect(
    await runLifecycle(
      inspectAgent("codex", environment(join(root, "empty"), { [name]: adapter.manifest })),
    ),
  ).toEqual({ harness: "codex", code: "not-installed", reason: "codex is not on PATH." });
});

test("a CLI found without its bundled adapter reports a missing adapter", async () => {
  const installed = await installCli(acpManifest.codex.locate.cli);
  expect(await runLifecycle(inspectAgent("codex", environment(installed.directory)))).toEqual({
    harness: "codex",
    code: "adapter-missing",
    cli: { command: installed.command, version: runtimeVersion },
    reason: `The bundled ${acpManifest.codex.locate.package} adapter is missing.`,
  });
});

test("a native ACP CLI older than the pinned minimum is not detected", async () => {
  const installed = await installCli(acpManifest.opencode.locate.cli);
  expect(await runLifecycle(inspectAgent("opencode", environment(installed.directory)))).toEqual({
    harness: "opencode",
    code: "below-minimum",
    cli: { command: installed.command, version: runtimeVersion },
    reason: `opencode ${runtimeVersion} is older than ${acpManifest.opencode.minVersion}.`,
  });
});

test("Antigravity reports the actual command when its CLI is missing", async () => {
  expect(await runLifecycle(inspectAgent("antigravity", environment(join(root, "empty"))))).toEqual(
    {
      harness: "antigravity",
      code: "not-installed",
      reason: "agy is not on PATH.",
    },
  );
});

test.each([
  ["1.0.0-beta.2", "1.0.0-beta.10"],
  ["1.0.0-alpha.9", "1.0.0-alpha.10"],
  ["1.0.0-beta.11", "1.0.0-rc.1"],
  ["1.0.0-alpha", "1.0.0-alpha.1"],
  ["1.0.0-alpha.1", "1.0.0-alpha.beta"],
  ["1.0.0-1", "1.0.0-alpha"],
  ["1.0.0-rc.1", "1.0.0"],
  ["0.174.0-alpha.10", "0.174.0"],
  ["1.0.0", "1.0.1-alpha.1"],
])("semver precedence: %s sorts below %s", (lower, higher) => {
  expect(compareVersions(lower, higher)).toBeLessThan(0);
  expect(compareVersions(higher, lower)).toBeGreaterThan(0);
});

test("versions compare numerically and a prerelease sorts below its release", () => {
  expect(compareVersions("0.110.0", "0.109.0")).toBeGreaterThan(0);
  expect(compareVersions("2.3.2", "2.3.10")).toBeLessThan(0);
  expect(compareVersions("2.8.0-beta.1", "2.8.0")).toBeLessThan(0);
  expect(compareVersions("2.8.0", "2.8.0")).toBe(0);
  expect(parseVersion("opencode v2.3.2\n")).toBe("2.3.2");
});
