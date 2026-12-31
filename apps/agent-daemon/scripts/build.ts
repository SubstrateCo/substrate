import {
  compileLaunchPackage,
  compileProgram,
  stageInstalledPackages,
  thirdPartyNotices,
} from "./packaging/package-assets.ts";
import { cp, lstat, mkdir, realpath, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// ACP adapters and the skills CLI run as their own executables. harness-runtime finds them by
// package name from the worker (acp/detect.ts, skill-packages.ts), so they ship as package folders.
const harnessLaunchPackages = [
  "@agentclientprotocol/claude-agent-acp",
  "@agentclientprotocol/codex-acp",
  "skills",
] as const;
// The worker bundles these. The ACP SDK's fromMcpServer must get an McpServer from the copy it
// imports, and one bundle holds one copy. They are staged only for their license notices.
const harnessWorkerPackages = [
  "@agentclientprotocol/sdk",
  "@modelcontextprotocol/sdk",
  "@modelcontextprotocol/server",
] as const;
const harnessRuntimeDirectory = fileURLToPath(
  new URL("../../../packages/harness-runtime/", import.meta.url),
);

// The adapters' bundled agent CLIs. Substrate always launches an adapter with its cliEnv set to
// the user's CLI (inspectAgent in packages/harness-runtime/src/acp/detect/detect.ts), and the adapters resolve these
// packages only when that variable is unset, at spawn time rather than at module load:
// - codex-acp dist/index.js:28495 and :57067 resolve @openai/codex/bin/codex.js only without
//   CODEX_PATH. Excluding @openai/codex also drops its platform binaries.
// - claude-agent-acp dist/claude-cli.js:20 returns CLAUDE_CODE_EXECUTABLE before
//   installedClaudeCliPath resolves the SDK's platform binary, and dist/v1/acp-agent.js:7682
//   and dist/v2/agent.js:880 pass that path to the SDK as pathToClaudeCodeExecutable. The SDK itself stays: the adapter
//   imports it at module load.
const harnessWorkerExcludedPackages = [
  "@openai/codex",
  "@anthropic-ai/claude-agent-sdk-darwin-arm64",
  "@anthropic-ai/claude-agent-sdk-darwin-x64",
  "@anthropic-ai/claude-agent-sdk-linux-arm64",
  "@anthropic-ai/claude-agent-sdk-linux-arm64-musl",
  "@anthropic-ai/claude-agent-sdk-linux-x64",
  "@anthropic-ai/claude-agent-sdk-linux-x64-musl",
  "@anthropic-ai/claude-agent-sdk-win32-arm64",
  "@anthropic-ai/claude-agent-sdk-win32-x64",
] as const;

/**
 * Stage the launch packages' installed graph, then compile their launchers. Returns
 * their versions for the app manifest, so packaging includes exactly these folders.
 */
export async function stageHarnessProductionAssets(outdir: string) {
  // A fixed folder: bundles name their source paths in comments, so the same sources give the
  // same bytes, and differential updates download less.
  const staging = fileURLToPath(new URL("../.harness-staging/", import.meta.url));
  await rm(staging, { recursive: true, force: true });
  try {
    const staged = join(staging, "node_modules");
    const versions = await stageInstalledPackages({
      names: [...harnessLaunchPackages, ...harnessWorkerPackages],
      exclude: harnessWorkerExcludedPackages,
      fromDirectory: harnessRuntimeDirectory,
      nodeModulesDirectory: staged,
    });
    const launchVersions: Record<string, string> = {};
    for (const name of harnessLaunchPackages) {
      const version = await compileLaunchPackage(
        join(staged, name),
        join(outdir, "node_modules", name),
      );
      if (version !== versions[name]) throw new Error(`Staged ${name} changed version.`);
      launchVersions[name] = version;
    }
    await writeFile(
      join(outdir, "harness-third-party-notices.txt"),
      await thirdPartyNotices(staged),
    );
    return launchVersions;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

export async function bundleDaemon(outdir: string, development = false) {
  const result = await Bun.build({
    entrypoints: [
      fileURLToPath(new URL("../src/harness/worker/harness-worker.ts", import.meta.url)),
    ],
    outdir,
    naming: "harness-worker-entry.mjs",
    minify: { whitespace: !development },
    target: "node",
    format: "esm",
    define: { "process.env.SUBSTRATE_AGENT_BUILD": '"development"' },
    // No externals: production ships launch packages only as their bin scripts. The worker
    // finds those by path at run time, and bundles any library it imports, such as skills.
  });
  if (!result.success) throw new AggregateError(result.logs, "Harness worker bundle failed.");
  const daemon = await Bun.build({
    entrypoints: [fileURLToPath(new URL("../src/main.ts", import.meta.url))],
    outdir,
    naming: "agent-daemon.mjs",
    minify: { whitespace: !development },
    target: "node",
    format: "esm",
    define: { "process.env.SUBSTRATE_AGENT_BUILD": '"development"' },
  });
  if (!daemon.success) throw new AggregateError(daemon.logs, "Agent daemon bundle failed.");
  await cp(
    fileURLToPath(new URL("../../../packages/client-storage/migrations/", import.meta.url)),
    join(outdir, "client-storage-migrations"),
    { recursive: true },
  );
  if (development) {
    const dependencies = join(harnessRuntimeDirectory, "node_modules");
    const destination = join(outdir, "node_modules");
    const existing = await lstat(destination).catch(() => undefined);
    if (existing?.isSymbolicLink()) {
      if ((await realpath(destination)) !== (await realpath(dependencies)))
        throw new Error("Unexpected development dependencies link.");
      await unlink(destination);
    }
    await mkdir(destination, { recursive: true });
    // Link resolved package roots individually: a junction around Bun's node_modules
    // changes how its relative package links resolve on Windows.
    for (const name of harnessLaunchPackages) {
      const source = await realpath(join(dependencies, name));
      const target = join(destination, name);
      await mkdir(dirname(target), { recursive: true });
      if ((await realpath(target).catch(() => undefined)) === source) continue;
      if (await lstat(target).catch(() => undefined)) await unlink(target);
      await symlink(source, target, process.platform === "win32" ? "junction" : "dir");
    }
  }
}

export async function compileDaemon(outdir: string) {
  const extension = process.platform === "win32" ? ".exe" : "";
  await compileProgram(
    fileURLToPath(new URL("../src/main.ts", import.meta.url)),
    join(outdir, `agent-daemon${extension}`),
  );
  await compileProgram(
    fileURLToPath(new URL("../src/harness/worker/harness-worker.ts", import.meta.url)),
    join(outdir, `harness-worker${extension}`),
  );
  await cp(
    fileURLToPath(new URL("../../../packages/client-storage/migrations/", import.meta.url)),
    join(outdir, "client-storage-migrations"),
    { recursive: true },
  );
}

if (import.meta.main) {
  const outdir = fileURLToPath(new URL("../dist/", import.meta.url));
  await rm(outdir, { recursive: true, force: true });
  await compileDaemon(outdir);
  await stageHarnessProductionAssets(outdir);
}
