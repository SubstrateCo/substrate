import { targets } from "../targets.ts";
import { expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

for (const command of ["models", "size", "--help"]) {
  test(`${command} returns JSON without creating a ledger or invoking external commands`, async () => {
    const directory = await mkdtemp(join(tmpdir(), "eval-static-"));
    try {
      const child = Bun.spawn(
        [
          process.execPath,
          resolve(import.meta.dirname, "cli.ts"),
          command,
          "--store",
          join(directory, "ledger.sqlite"),
        ],
        { cwd: directory, env: { ...process.env, PATH: "" }, stdout: "pipe", stderr: "pipe" },
      );
      const [exit, stdout, stderr] = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ]);
      expect({ exit, stderr }).toEqual({ exit: 0, stderr: "" });
      const result = JSON.parse(stdout);
      if (command === "models") expect(result).toEqual(targets);
      else if (command === "size") {
        expect(result.always.characters).toBeGreaterThan(0);
        expect(
          result.parts.find((part: { name: string }) => part.name === "Startup instructions")
            .characters,
        ).toBeGreaterThan(0);
        expect(result.tools.length).toBeGreaterThan(0);
        expect(result.skills.length).toBeGreaterThan(0);
      } else {
        expect(result.commands).toContain("models");
        expect(result.commands).toContain("size");
      }
      expect(await readdir(directory)).toEqual([]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
}
