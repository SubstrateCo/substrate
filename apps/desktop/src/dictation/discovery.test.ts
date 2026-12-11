import { hexInstalled } from "./discovery.ts";
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

test.skipIf(process.platform !== "win32")(
  "a missing preferred Hex installation does not hide one later on PATH",
  async () => {
    const temporary = join(tmpdir(), "opencode");
    await mkdir(temporary, { recursive: true });
    const root = await mkdtemp(join(temporary, "hex-discovery-"));
    const previous = { appData: process.env.APPDATA, path: process.env.PATH };
    try {
      const bin = join(root, "bin");
      await mkdir(bin);
      process.env.APPDATA = join(root, "profile");
      process.env.PATH = [join(root, "missing-bin"), bin].join(delimiter);
      expect(await hexInstalled()).toBe(false);
      await writeFile(join(bin, "hex.com"), "");
      expect(await hexInstalled()).toBe(true);
    } finally {
      if (previous.appData === undefined) delete process.env.APPDATA;
      else process.env.APPDATA = previous.appData;
      if (previous.path === undefined) delete process.env.PATH;
      else process.env.PATH = previous.path;
      await rm(root, { recursive: true, force: true });
    }
  },
);
