import { bundleDaemon } from "@substrate/agent-daemon/build";

import { fileURLToPath } from "node:url";

const preloads = {
  "preload.ts": "preload.cjs",
  "overlay-preload.ts": "overlay-preload.cjs",
  "meeting-preload.ts": "meeting-preload.cjs",
};

const developmentDirectory = fileURLToPath(new URL("../.runtime/", import.meta.url));

export async function bundlePreload(outdir = developmentDirectory) {
  for (const [entry, naming] of Object.entries(preloads)) {
    const result = await Bun.build({
      entrypoints: [fileURLToPath(new URL(`../src/${entry}`, import.meta.url))],
      outdir,
      naming,
      minify: { whitespace: outdir !== developmentDirectory },
      target: "node",
      format: "cjs",
      external: ["electron"],
    });
    if (!result.success) throw new AggregateError(result.logs, "Desktop preload bundle failed.");
  }
}

if (import.meta.main) {
  await bundlePreload();
  await bundleDaemon(developmentDirectory, true);
}
