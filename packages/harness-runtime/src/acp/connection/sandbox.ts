import { HarnessError } from "../../errors.ts";
import { safePath } from "../../paths.ts";
import { searchPath } from "../../process/shell-path.ts";
import { containsPath, sandboxEnvironment, type SandboxLaunch } from "../../sandbox/policy.ts";
import { startSandbox } from "../../sandbox/process.ts";
import type { AcpLaunch } from "../api.ts";
import { syncSandboxCredentials } from "../auth/sandbox-credentials.ts";
import type { AcpProcess } from "./connection.ts";
import { access, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join, parse, sep } from "node:path";

function assetRoot(path: string) {
  // A bundled adapter is self-contained. In development, its installed package
  // graph can use sibling dependencies under node_modules.
  const marker = `${sep}node_modules${sep}`;
  const index = path.indexOf(marker);
  return index < 0 ? dirname(path) : path.slice(0, index + marker.length - 1);
}

export async function prepareSandboxLaunch(
  agent: AcpLaunch,
  cwd: string,
  folder: string,
): Promise<SandboxLaunch> {
  const stateDirectory = await safePath(folder, ".harness-state", true);
  const directories = Object.fromEntries(
    await Promise.all(
      ["home", "temp", "config", "data", "cache", "state", "claude", "codex"].map(
        async (name) => [name, await safePath(stateDirectory, name, true)] as const,
      ),
    ),
  );
  const path = agent.env?.PATH ?? (await searchPath());
  const environment = sandboxEnvironment(process.env, {
    ...agent.env,
    PATH: path,
    HOME: directories.home!,
    USERPROFILE: directories.home!,
    APPDATA: directories.config!,
    LOCALAPPDATA: directories.data!,
    TEMP: directories.temp!,
    TMP: directories.temp!,
    TMPDIR: directories.temp!,
    XDG_CONFIG_HOME: directories.config!,
    XDG_DATA_HOME: directories.data!,
    XDG_CACHE_HOME: directories.cache!,
    XDG_STATE_HOME: directories.state!,
    CLAUDE_CONFIG_DIR: directories.claude!,
    CODEX_HOME: directories.codex!,
  });
  // Environment-based native sign-ins are deliberate credential grants too.
  for (const key of [
    "ANTHROPIC_API_KEY",
    "CLAUDE_CODE_OAUTH_TOKEN",
    "OPENAI_API_KEY",
    "CODEX_API_KEY",
  ]) {
    if (process.env[key]) environment[key] = process.env[key]!;
  }
  const assets = [
    agent.command,
    ...agent.args.filter((arg) => isAbsolute(arg)),
    ...[agent.env?.CODEX_PATH, agent.env?.CLAUDE_CODE_EXECUTABLE].filter(
      (value): value is string => !!value,
    ),
  ];
  const readonly = assets.map(assetRoot);
  const codex = agent.env?.CODEX_PATH;
  if (codex) {
    const packageRoot = dirname(dirname(codex));
    if (
      await access(join(packageRoot, "codex-package.json")).then(
        () => true,
        () => false,
      )
    )
      readonly.push(packageRoot);
  }
  // Discover tool installation directories, not profiles/history. Never use
  // the helper's writable profile grants.
  for (const entry of path.split(delimiter)) {
    if (!isAbsolute(entry)) continue;
    const canonical = await realpath(entry).catch(() => undefined);
    if (!canonical || canonical === parse(canonical).root || containsPath(canonical, homedir()))
      continue;
    if (
      process.platform === "win32" &&
      containsPath(process.env.SystemRoot ?? "C:\\Windows", canonical)
    )
      continue;
    readonly.push(canonical);
  }
  const readonlyPaths = [
    ...new Set(
      await Promise.all(
        readonly.map(async (entry) => {
          await access(entry);
          return realpath(entry);
        }),
      ),
    ),
  ];
  const canonicalFolder = await realpath(folder);
  const canonicalCwd = await realpath(cwd);
  return {
    command: agent.command,
    args: agent.args,
    cwd: canonicalCwd,
    stateDirectory,
    writablePaths: [...new Set([canonicalCwd, canonicalFolder])],
    readonlyPaths,
    environment,
  };
}

export function sandboxAcpProcess(folder: string, model?: string) {
  return async (agent: AcpLaunch, cwd: string): Promise<AcpProcess> => {
    const launch = await prepareSandboxLaunch(agent, cwd, folder);
    await syncSandboxCredentials(agent, launch, model);
    const child = await startSandbox(launch);
    child.stderr.resume();
    return {
      transport: child.transport,
      exited: child.completion.then(
        (status) =>
          new HarnessError(
            "process-exit",
            `${agent.harness} isolated ACP exited with code ${status.exitCode}.`,
          ),
        () => new HarnessError("process-exit", `${agent.harness} isolated ACP failed.`),
      ),
      stop: () => child.stop(),
    };
  };
}
