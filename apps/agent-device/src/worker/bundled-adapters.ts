import { createDetectionEnvironment } from "@substrate/harness-runtime/detection";

import { atomicWrite } from "../storage/files.ts";
import { join } from "node:path";

export interface BundledAdapter {
  packageName: string;
  bin: string;
  script: string;
}
let bundled: readonly BundledAdapter[] = [];
/** The generated standalone entry supplies self-contained ACP scripts before dispatching the CLI. */
export function configureBundledAdapters(adapters: readonly BundledAdapter[]) {
  bundled = adapters;
}

export async function materializeBundledAdapters(accountDirectory: string) {
  if (!bundled.length) return undefined;
  const manifests = new Map<string, string>();
  for (const adapter of bundled) {
    const directory = join(
      accountDirectory,
      ".runtime",
      "adapters",
      ...adapter.packageName.split("/"),
    );
    const manifest = join(directory, "package.json");
    await atomicWrite(join(directory, "adapter.mjs"), adapter.script);
    await atomicWrite(
      manifest,
      JSON.stringify({
        name: adapter.packageName,
        type: "module",
        bin: { [adapter.bin]: "adapter.mjs" },
      }),
    );
    manifests.set(adapter.packageName, manifest);
  }
  return createDetectionEnvironment({
    execPath: process.execPath,
    resolvePackage: (name) => manifests.get(name),
    adapterArgs: (script) => ["__acp-adapter", script],
  });
}
