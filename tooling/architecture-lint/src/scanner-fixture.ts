import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const scanner = resolve(
  import.meta.dirname,
  "../../../.opencode/skills/codebase-architecture/scripts/scan.ts",
);

export interface ScannerFixtureConfig {
  layers: unknown[];
  entrypoints: unknown[];
  languages?: string[];
}

export function scanFixture(sources: Record<string, string>, config: ScannerFixtureConfig) {
  const root = mkdtempSync(join(tmpdir(), "architecture-scanner-"));
  try {
    for (const [file, text] of Object.entries(sources)) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), text);
    }
    const path = join(root, "architecture.config.json");
    writeFileSync(path, JSON.stringify(config));
    const result = spawnSync("bun", [scanner, "--config", path, "--json"], {
      encoding: "utf8",
      timeout: 5000,
    });
    assert.ifError(result.error);
    return result;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
