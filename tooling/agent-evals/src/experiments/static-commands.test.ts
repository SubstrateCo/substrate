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
        expect(result.options.configuration).toContain("--harness claude|opencode|codex");
        expect(result.notes).toContain(
          "--harness codex --models terra selects codex-terra; without --harness, terra selects OpenCode.",
        );
      }
      expect(await readdir(directory)).toEqual([]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
}

test("Codex CLI planning persists canonical targets and results resolve model aliases", async () => {
  const directory = await mkdtemp(join(tmpdir(), "eval-codex-selection-"));
  const cli = async (...args: string[]) => {
    const child = Bun.spawn(
      [
        process.execPath,
        resolve(import.meta.dirname, "cli.ts"),
        ...args,
        "--store",
        join(directory, "ledger.sqlite"),
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    const [exit, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    expect({ exit, stderr }).toEqual({ exit: 0, stderr: "" });
    return JSON.parse(stdout);
  };
  try {
    const plan = await cli(
      "plan",
      "--label",
      "codex-selection",
      "--scenarios",
      "contact-phone",
      "--harness",
      "codex",
      "--models",
      "terra",
    );
    expect(plan.config.models).toEqual(["codex-terra"]);
    expect(plan.targets).toEqual([
        { label: "codex-terra", harness: "codex", modelId: "gpt-6.1-terra" },
    ]);
    expect(plan.counts).toEqual({ pending: 1, running: 0, completed: 0, infra_failed: 0 });
    const results = await cli(
      "results",
      "codex-selection",
      "--harness",
      "codex",
      "--model",
      "terra",
    );
    expect(results.filters.model).toBe("codex-terra");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 60_000);
