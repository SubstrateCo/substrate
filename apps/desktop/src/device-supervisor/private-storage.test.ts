import { privateDirectory, verifyWindowsAccess } from "./private-storage.ts";
import { test } from "bun:test";
import { rejects } from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

test.skipIf(process.platform !== "win32")(
  "Windows discovery accepts a private manifest and rejects shared access",
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "device owner's data-"));
    try {
      await privateDirectory(directory);
      const path = join(directory, "runtime.json");
      await writeFile(path, "{}");
      await verifyWindowsAccess(directory);
      await verifyWindowsAccess(path);
      await promisify(execFile)("icacls.exe", [path, "/grant", "*S-1-1-0:R"], {
        windowsHide: true,
      });
      await rejects(verifyWindowsAccess(path));
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
  15_000,
);
