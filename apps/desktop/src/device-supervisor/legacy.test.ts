import { readLegacyInstallation } from "./legacy.ts";
import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("malformed legacy installation IDs do not block a fresh device", async () => {
  const directory = await mkdtemp(join(tmpdir(), "substrate-legacy-"));
  try {
    expect(await readLegacyInstallation(directory)).toBeNull();
    await writeFile(join(directory, "installation-id"), "invalid legacy id");
    expect(await readLegacyInstallation(directory)).toBeNull();
    const id = crypto.randomUUID();
    await writeFile(join(directory, "installation-id"), id);
    expect(await readLegacyInstallation(directory)).toBe(id);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
