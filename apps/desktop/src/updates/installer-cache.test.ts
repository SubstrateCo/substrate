import { removeInstalledDownload } from "./installer-cache.ts";
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("retain one installer after update, preserving a different pending release of the same size", async () => {
  const cache = await mkdtemp(join(tmpdir(), "installer-cache-"));
  const pending = join(cache, "pending");
  const download = join(pending, "Substrate-Setup.exe");
  const base = join(cache, "installer.exe");
  try {
    await mkdir(pending);
    await writeFile(base, "version1");
    await writeFile(download, "version2");
    await removeInstalledDownload(cache);
    expect(await readFile(download, "utf8")).toBe("version2");

    await writeFile(base, "version2");
    await removeInstalledDownload(cache);
    expect(await readdir(pending)).toEqual([]);
    expect(await readFile(base, "utf8")).toBe("version2");
  } finally {
    await rm(cache, { recursive: true, force: true });
  }
});
