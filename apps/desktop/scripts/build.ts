import { resolvePublicConfig } from "../src/transport/protocols/public-config.ts";
import { resolveReleaseRepository } from "../src/updates/release-repository.ts";
import { bundleHarnessWorker, stageHarnessProductionAssets } from "./harness-worker.ts";
import { bundlePreload } from "./preload.js";
import { cp, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const desktop = fileURLToPath(new URL("../", import.meta.url));
const web = fileURLToPath(new URL("../../web/", import.meta.url));
const publicConfig = resolvePublicConfig(process.env, { packaged: true });
const manifest = JSON.parse(await readFile(`${desktop}/package.json`, "utf8"));
const releaseRepository = resolveReleaseRepository(process.env, manifest.build?.publish ?? {});
await rm(`${desktop}/dist`, { recursive: true, force: true });
const renderer = Bun.spawn([process.execPath, "run", "build"], {
  cwd: web,
  stdout: "inherit",
  stderr: "inherit",
});
if ((await renderer.exited) !== 0) throw new Error("Renderer build failed.");
const result = await Bun.build({
  entrypoints: [fileURLToPath(new URL("../src/main.ts", import.meta.url))],
  outdir: `${desktop}/dist`,
  naming: "app.js",
  minify: { whitespace: true },
  target: "node",
  format: "esm",
  external: ["electron"],
});
if (!result.success) throw new AggregateError(result.logs, "Desktop main build failed.");
// Electron compiles the main bundle on every launch. Node's compile cache keeps the compiled code
// between launches, keyed by file content, so it must be on before the bundle loads.
await writeFile(
  `${desktop}/dist/main.js`,
  [
    'import { app } from "electron";',
    'import module from "node:module";',
    'import { join } from "node:path";',
    'module.enableCompileCache?.(join(app.getPath("temp"), "substrate-compile-cache"));',
    'await import("./app.js");',
    "",
  ].join("\n"),
);
await bundlePreload(`${desktop}/dist`);
const cacheWorker = await Bun.build({
  entrypoints: [fileURLToPath(new URL("../src/cache/workspace-cache-worker.ts", import.meta.url))],
  outdir: `${desktop}/dist`,
  naming: "workspace-cache-worker.mjs",
  minify: { whitespace: true },
  target: "node",
  format: "esm",
});
if (!cacheWorker.success)
  throw new AggregateError(cacheWorker.logs, "Desktop workspace cache worker build failed.");
await bundleHarnessWorker(`${desktop}/dist`);
const harnessDependencies = await stageHarnessProductionAssets(`${desktop}/dist`);
const { name, version, description, author } = manifest;
await Promise.all([
  cp(
    fileURLToPath(
      new URL("../../../packages/client-storage/workspace-cache-migrations/", import.meta.url),
    ),
    `${desktop}/dist/workspace-cache-migrations`,
    { recursive: true },
  ),
  cp(`${desktop}/assets`, `${desktop}/dist/assets`, { recursive: true }),
  cp(`${web}/dist`, `${desktop}/dist/renderer`, { recursive: true }),
  cp(`${desktop}/src/shell/offline.html`, `${desktop}/dist/offline.html`),
  cp(`${desktop}/src/shell/offline.css`, `${desktop}/dist/offline.css`),
  writeFile(`${desktop}/dist/desktop-config.json`, JSON.stringify(publicConfig)),
  writeFile(`${desktop}/dist/update-config.json`, JSON.stringify(releaseRepository)),
  writeFile(
    `${desktop}/dist/package.json`,
    JSON.stringify({
      name,
      version,
      description,
      author,
      type: "module",
      main: "main.js",
      dependencies: harnessDependencies,
    }),
  ),
]);
