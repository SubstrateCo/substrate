import { expect, test } from "bun:test";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

test("guidance returns the repo skill without storage or external commands", async () => {
  const directory = await mkdtemp(join(tmpdir(), "eval-guidance-"));
  try {
    const child = Bun.spawn(
      [
        process.execPath,
        resolve(import.meta.dirname, "cli.ts"),
        "guidance",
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
    const { guidance } = JSON.parse(stdout);
    const skill = await readFile(
      resolve(import.meta.dirname, "../../../../.opencode/skills/agent-evals/SKILL.md"),
      "utf8",
    );
    expect(guidance).toBe(skill.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "").trim());
    expect(guidance).toContain("explicit user consent");
    expect(guidance).toContain("EVALS_OPENCODE_AUTH");
    expect(guidance).toContain("--scenarios contact-from-conversation --models sol --seed 42");
    expect(guidance).toContain("bun run evals resume contacts-unique");
    expect(await readdir(directory)).toEqual([]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
