import type { BundledAdapter } from "../src/worker/bundled-adapters.ts";
import { mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

export const targets = {
  "darwin-arm64": "bun-darwin-arm64",
  "darwin-x64": "bun-darwin-x64",
  "win32-x64": "bun-windows-x64",
  "linux-x64": "bun-linux-x64",
  "linux-arm64": "bun-linux-arm64",
} as const;

if (import.meta.main) {
  const requested = process.argv.slice(2);
  const selected = requested.includes("--all")
    ? Object.keys(targets)
    : [requested[0] ?? `${process.platform}-${process.arch}`];
  const repository = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
  const require = createRequire(join(repository, "packages", "harness-runtime", "package.json"));
  const adapters: BundledAdapter[] = [];
  for (const [packageName, bin] of [
    ["@agentclientprotocol/claude-agent-acp", "claude-agent-acp"],
    ["@agentclientprotocol/codex-acp", "codex-acp"],
  ] as const) {
    const manifestPath = require.resolve(`${packageName}/package.json`);
    const manifest = z
      .object({ bin: z.record(z.string(), z.string()) })
      .parse(JSON.parse(await readFile(manifestPath, "utf8")));
    const relative = manifest.bin[bin];
    if (!relative) throw new Error(`ACP executable missing: ${bin}`);
    const bundle = await Bun.build({
      entrypoints: [resolve(manifestPath, "..", relative)],
      target: "bun",
      format: "esm",
      minify: true,
    });
    if (!bundle.success || bundle.outputs.length !== 1)
      throw new AggregateError(bundle.logs, `Could not bundle ${packageName}`);
    adapters.push({ packageName, bin, script: await bundle.outputs[0]!.text() });
  }
  const generatedDirectory = join(repository, "apps", "agent-device", ".compile");
  await mkdir(generatedDirectory, { recursive: true });
  const entry = join(generatedDirectory, "entry.ts");
  const bundledEntry = join(generatedDirectory, "bundle.mjs");
  const skillsCli = require.resolve("skills/bin/cli.mjs");
  await writeFile(
    entry,
    `import { configureBundledAdapters } from "../src/worker/bundled-adapters.ts";\nimport { configureSkillsCli } from "../src/cli/skills-cli.ts";\nimport { runCli } from "../src/cli/main.ts";\nconfigureBundledAdapters(${JSON.stringify(adapters)});\nconfigureSkillsCli(async () => { await import(${JSON.stringify(skillsCli.replaceAll("\\", "/"))}); });\nawait runCli();\n`,
  );
  try {
    const bundle = await Bun.build({
      entrypoints: [entry],
      target: "bun",
      format: "esm",
      define: { SUBSTRATE_DEVICE_COMPILED: "true" },
      plugins: [
        {
          name: "standalone-skills-cli",
          setup(build) {
            build.onLoad(
              { filter: /[\\/]agent-folder[\\/]skill-packages\.ts$/ },
              async ({ path }) => {
                const source = await readFile(path, "utf8");
                const expression = 'fileURLToPath(import.meta.resolve("skills/bin/cli.mjs"))';
                if (!source.includes(expression))
                  throw new Error("Skills CLI launch expression changed.");
                return { contents: source.replace(expression, '"__skills-cli"'), loader: "ts" };
              },
            );
          },
        },
      ],
    });
    if (!bundle.success || bundle.outputs.length !== 1)
      throw new AggregateError(bundle.logs, "Could not bundle standalone device.");
    await writeFile(bundledEntry, await bundle.outputs[0]!.text());
    for (const target of selected) {
      if (!(target in targets)) throw new Error(`Unsupported compile target: ${target}`);
      const directory = join(repository, "apps", "agent-device", "release", target);
      await mkdir(directory, { recursive: true });
      const outfile = join(
        directory,
        target.startsWith("win32") ? "substrate-device.exe" : "substrate-device",
      );
      // SAFETY: the target membership check above restricts this string to the supported matrix.
      const result = Bun.spawnSync(
        [
          process.execPath,
          "build",
          "--compile",
          "--define=SUBSTRATE_DEVICE_COMPILED=true",
          `--target=${targets[target as keyof typeof targets]}`,
          bundledEntry,
          "--outfile",
          outfile,
        ],
        { cwd: generatedDirectory, stdout: "inherit", stderr: "inherit" },
      );
      if (result.exitCode !== 0)
        throw new Error(`Compile failed for ${target} (exit ${result.exitCode}).`);
    }
  } finally {
    await rm(entry, { force: true });
    await rm(bundledEntry, { force: true });
  }
}
