import { harnessKinds, type HarnessAgent } from "@substrate/contracts/harness-runtime";

import { createHarnessHost } from "../host.ts";
import { runLifecycle } from "../native.ts";
import { agentDirectory } from "../paths.ts";
import { materialize, prepareAgentFiles } from "./config.ts";
import { prepareClaudeBridge, syncClaudeSkills } from "./shared-layout.ts";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

let root: string;
const agent: HarnessAgent = {
  id: "agent-a",
  harness: "opencode",
  instructions: "Work carefully.",
  enabled: true,
  managedSkills: [],
  tools: null,
};
beforeEach(async () => {
  await mkdir(join(tmpdir(), "opencode"), { recursive: true });
  root = await mkdtemp(join(tmpdir(), "opencode", "shared-layout-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

test("harness round trips share custom instructions, skill edits and supporting files", async () => {
  const host = await createHarnessHost({ accountDirectory: root });
  const directory = await agentDirectory(root, "org-a", agent.id);
  try {
    await host.configure({ organizationId: "org-a", agents: [agent] });
    await writeFile(
      join(directory, "AGENTS.md"),
      `${await readFile(join(directory, "AGENTS.md"), "utf8")}\nKeep my rules.\n`,
    );
    for (const harness of ["opencode", "codex", "claude", "opencode", "claude"] as const) {
      await host.configure({ organizationId: "org-a", agents: [{ ...agent, harness }] });
      const scope = { organizationId: "org-a", agentId: agent.id, harness };
      await host.saveSkill({
        ...scope,
        skill: {
          id: "review",
          name: "review",
          description: "Review.",
          content: `Edited through ${harness}`,
        },
      });
      await mkdir(join(directory, ".agents/skills/review/references"), { recursive: true });
      await writeFile(
        join(directory, ".agents/skills/review/references/check.md"),
        "Keep this asset.",
      );
      expect((await host.scanConfiguration(scope)).skills[0]?.content).toBe(
        `Edited through ${harness}`,
      );
      expect(await readFile(join(directory, "AGENTS.md"), "utf8")).toContain("Keep my rules.");
      if (harness === "claude") {
        expect(await readFile(join(directory, "CLAUDE.md"), "utf8")).toBe("@AGENTS.md\n");
        expect(
          await readFile(join(directory, ".claude/skills/review/references/check.md"), "utf8"),
        ).toBe("Keep this asset.");
        await writeFile(
          join(directory, ".claude/skills/review/references/check.md"),
          "Edited through Claude.",
        );
        expect(
          await readFile(join(directory, ".agents/skills/review/references/check.md"), "utf8"),
        ).toBe("Edited through Claude.");
      }
    }
    await host.deleteSkill({
      organizationId: "org-a",
      agentId: agent.id,
      harness: "claude",
      id: "review",
    });
    expect(
      (
        await host.scanConfiguration({
          organizationId: "org-a",
          agentId: agent.id,
          harness: "claude",
        })
      ).skills,
    ).toEqual([]);
    expect(await Bun.file(join(directory, ".claude/skills/review/SKILL.md")).exists()).toBe(false);
  } finally {
    await host.dispose();
  }
});

for (const from of harnessKinds) {
  for (const to of harnessKinds) {
    if (from === to) continue;
    test(`switching ${from} to ${to} shares only the outgoing agent's local skill files`, async () => {
      const directory = await agentDirectory(root, "org-a", agent.id);
      const configure = (harness: HarnessAgent["harness"]) =>
        runLifecycle(
          materialize(root, { organizationId: "org-a", agents: [{ ...agent, harness }] }),
        );
      await configure(from);
      const source = join(directory, `.${from}/skills`);
      const shared = join(directory, ".agents/skills");
      await mkdir(join(source, "review/scripts"), { recursive: true });
      await writeFile(join(source, "review/SKILL.md"), "---\nname: review\n---\n\nLocal.");
      await writeFile(join(source, "review/scripts/check.sh"), "script", { mode: 0o700 });
      await writeFile(join(source, "notes.txt"), "local notes");
      await mkdir(join(shared, "existing"), { recursive: true });
      await mkdir(join(source, "existing"), { recursive: true });
      await writeFile(join(source, "existing/file"), "native");
      await writeFile(join(shared, "existing/file"), "shared");
      await configure(from);
      await rejects(lstat(join(shared, "review")), { code: "ENOENT" });
      await configure(to);
      expect(await readFile(join(shared, "review/scripts/check.sh"), "utf8")).toBe("script");
      expect(await readFile(join(shared, "review/SKILL.md"), "utf8")).toContain("Local.");
      expect(await readFile(join(shared, "notes.txt"), "utf8")).toBe("local notes");
      expect(await readFile(join(shared, "existing/file"), "utf8")).toBe("shared");
      expect(await readFile(join(source, "existing/file"), "utf8")).toBe("native");
      if (to === "claude")
        expect(
          await readFile(join(directory, ".claude/skills/review/scripts/check.sh"), "utf8"),
        ).toBe("script");
    });
  }
}

test("a switch skips redirected skill paths and continues copying other files", async () => {
  const directory = await agentDirectory(root, "org-a", agent.id);
  const host = await createHarnessHost({ accountDirectory: root });
  try {
    await host.configure({ organizationId: "org-a", agents: [{ ...agent, harness: "claude" }] });
    const source = join(directory, ".claude/skills");
    const shared = join(directory, ".agents/skills");
    const outside = join(root, "outside");
    await mkdir(outside);
    await mkdir(join(source, "review"), { recursive: true });
    await mkdir(shared, { recursive: true });
    await writeFile(join(outside, "private.txt"), "private");
    await writeFile(join(source, "review/notes"), "keep local");
    await symlink(
      outside,
      join(source, "redirect"),
      process.platform === "win32" ? "junction" : "dir",
    );
    await symlink(
      outside,
      join(shared, "review"),
      process.platform === "win32" ? "junction" : "dir",
    );
    await writeFile(join(source, "other"), "transfer");
    await host.configure({ organizationId: "org-a", agents: [agent] });
    await rejects(lstat(join(shared, "redirect")), { code: "ENOENT" });
    await rejects(lstat(join(outside, "notes")), { code: "ENOENT" });
    expect(await readFile(join(shared, "other"), "utf8")).toBe("transfer");
  } finally {
    await host.dispose();
  }
});

test("adopts old Claude instructions without moving native skills", async () => {
  const directory = await agentDirectory(root, "org-a", agent.id);
  const instructions = "My old custom rules.\n";
  await writeFile(join(directory, "CLAUDE.md"), instructions);
  await mkdir(join(directory, ".claude/skills/review/scripts"), { recursive: true });
  await writeFile(
    join(directory, ".claude/skills/review/SKILL.md"),
    "---\nname: review\ndescription: Review.\n---\n\nOld skill.",
  );
  await writeFile(
    join(directory, ".claude/skills/review/scripts/check.ps1"),
    "Write-Output review",
  );
  await runLifecycle(
    prepareAgentFiles(directory, { ...agent, harness: "claude" }, { replaceInstructions: true }),
  );
  expect(await readFile(join(directory, "AGENTS.md"), "utf8")).toContain(instructions);
  expect(await readFile(join(directory, ".agents/legacy/CLAUDE.md"), "utf8")).toBe(instructions);
  expect(await readFile(join(directory, ".claude/skills/review/scripts/check.ps1"), "utf8")).toBe(
    "Write-Output review",
  );
  await rejects(lstat(join(directory, ".agents/skills/review")), { code: "ENOENT" });
  await runLifecycle(prepareAgentFiles(directory, { ...agent, harness: "codex" }));
  await runLifecycle(prepareAgentFiles(directory, { ...agent, harness: "claude" }));
  expect((await readFile(join(directory, "AGENTS.md"), "utf8")).split(instructions)).toHaveLength(
    2,
  );
});

test("conflicting legacy skills fail without overwriting either copy", async () => {
  const directory = await agentDirectory(root, "org-a", agent.id);
  for (const path of [".opencode/skills/review", ".agents/skills/review"]) {
    await mkdir(join(directory, path), { recursive: true });
    await writeFile(join(directory, path, "SKILL.md"), path);
  }
  await mkdir(join(directory, ".opencode/skills/new"), { recursive: true });
  await writeFile(join(directory, ".opencode/skills/new/SKILL.md"), "New skill.");
  await rejects(runLifecycle(prepareAgentFiles(directory, agent)), { code: "invalid-config" });
  expect(await readFile(join(directory, ".opencode/skills/review/SKILL.md"), "utf8")).toBe(
    ".opencode/skills/review",
  );
  expect(await readFile(join(directory, ".agents/skills/review/SKILL.md"), "utf8")).toBe(
    ".agents/skills/review",
  );
  expect(await Bun.file(join(directory, ".agents/skills/new/SKILL.md")).exists()).toBe(false);
});

test("different old managed skill versions regenerate rather than block adoption", async () => {
  const directory = await agentDirectory(root, "org-a", agent.id);
  for (const path of [".opencode/skills/review", ".agents/skills/review"]) {
    await mkdir(join(directory, path), { recursive: true });
    await writeFile(
      join(directory, path, "SKILL.md"),
      `---\nname: review\nsubstrateManaged: true\n---\n\n${path}`,
    );
  }
  await runLifecycle(
    prepareAgentFiles(directory, {
      ...agent,
      managedSkills: [
        {
          id: "review",
          name: "review",
          description: "Review.",
          content: "Current version.",
          installed: true,
        },
      ],
    }),
  );
  expect(await readFile(join(directory, ".agents/skills/review/SKILL.md"), "utf8")).toContain(
    "Current version.",
  );
});

test("adoption keeps executable assets and retires legacy OpenCode discovery paths", async () => {
  const directory = await agentDirectory(root, "org-a", agent.id);
  const skill = ".opencode/skills/review";
  await mkdir(join(directory, skill, "scripts"), { recursive: true });
  await writeFile(join(directory, skill, "SKILL.md"), "---\nname: review\n---\n\nReview.");
  const executable = join(directory, skill, "scripts/check.sh");
  await writeFile(executable, "#!/bin/sh\nexit 0\n", { mode: 0o700 });
  await runLifecycle(prepareAgentFiles(directory, agent));
  expect(
    await readFile(join(directory, ".agents/legacy/opencode-skills/review/SKILL.md"), "utf8"),
  ).toContain("Review.");
  expect(await Bun.file(join(directory, skill, "SKILL.md")).exists()).toBe(false);
  expect(
    (await lstat(join(directory, ".agents/skills/review/scripts/check.sh"))).mode & 0o777,
  ).toBe(
    (await lstat(join(directory, ".agents/legacy/opencode-skills/review/scripts/check.sh"))).mode &
      0o777,
  );
  await rm(join(directory, ".agents/skills/review"), { recursive: true });
  await runLifecycle(prepareAgentFiles(directory, agent));
  expect(await Bun.file(join(directory, ".agents/skills/review/SKILL.md")).exists()).toBe(false);
});

test("Claude gets missing links without replacing native skills or following outside links", async () => {
  const directory = await agentDirectory(root, "org-a", agent.id);
  const native = join(directory, ".claude/skills");
  const shared = join(directory, ".agents/skills");
  await mkdir(join(native, "local"), { recursive: true });
  await writeFile(join(native, "local/SKILL.md"), "Local");
  for (const name of ["local", "review", "new"]) {
    await mkdir(join(shared, name), { recursive: true });
    await writeFile(join(shared, name, "SKILL.md"), "Shared");
  }
  const outside = join(root, "outside");
  await mkdir(outside);
  await writeFile(join(outside, "SKILL.md"), "Outside.");
  const link = join(directory, ".claude/skills/review");
  await symlink(outside, link, process.platform === "win32" ? "junction" : "dir");
  await runLifecycle(syncClaudeSkills(directory, agent.id));
  await runLifecycle(syncClaudeSkills(directory, agent.id));
  expect(await readFile(join(outside, "SKILL.md"), "utf8")).toBe("Outside.");
  expect(await readFile(join(native, "local/SKILL.md"), "utf8")).toBe("Local");
  expect(await readFile(join(native, "new/SKILL.md"), "utf8")).toBe("Shared");
});

test("a redirected Claude skills folder cannot receive managed writes or block startup", async () => {
  const directory = await agentDirectory(root, "org-a", agent.id);
  const outside = join(root, "external-project");
  await mkdir(outside);
  await mkdir(join(directory, ".agents/skills/review"), { recursive: true });
  await mkdir(join(directory, ".claude"));
  await symlink(
    outside,
    join(directory, ".claude/skills"),
    process.platform === "win32" ? "junction" : "dir",
  );
  const warnings: string[] = [];
  await runLifecycle(
    materialize(
      root,
      { organizationId: "org-a", agents: [{ ...agent, harness: "claude" }] },
      (event) => warnings.push(event),
    ),
  );
  expect(warnings).toContain("harness.agent.skill-link-failed");
  await rejects(lstat(join(outside, "review")), { code: "ENOENT" });
});

test("a Windows line ending on the Claude bridge does not block the agent", async () => {
  const directory = await agentDirectory(root, "org-a", agent.id);
  const claude = { ...agent, harness: "claude" as const };
  await runLifecycle(prepareAgentFiles(directory, claude));
  await writeFile(join(directory, "CLAUDE.md"), "@AGENTS.md\r\n");
  await runLifecycle(prepareAgentFiles(directory, claude));
  expect(await readFile(join(directory, "CLAUDE.md"), "utf8")).toBe("@AGENTS.md\r\n");
});

test("conflicting instruction notes are not overwritten", async () => {
  const directory = await agentDirectory(root, "org-a", agent.id);
  await writeFile(join(directory, "AGENTS.md"), "Shared rules.");
  await writeFile(join(directory, "CLAUDE.md"), "Different rules.");
  await rejects(runLifecycle(prepareAgentFiles(directory, agent)), { code: "invalid-config" });
  expect(await readFile(join(directory, "AGENTS.md"), "utf8")).toBe("Shared rules.");
  expect(await readFile(join(directory, "CLAUDE.md"), "utf8")).toBe("Different rules.");
});

test("first Claude setup keeps distinct notes separate and never imports the bridge into AGENTS.md", async () => {
  const directory = await agentDirectory(root, "org-a", agent.id, "Research");
  const shared = join(directory, "AGENTS.md");
  const claude = join(directory, "CLAUDE.md");
  await writeFile(shared, "Shared rules.");
  await writeFile(claude, "Claude rules.");
  const host = await createHarnessHost({ accountDirectory: root });
  try {
    await host.configure({ organizationId: "org-a", agents: [{ ...agent, harness: "claude" }] });
    expect(await readFile(claude, "utf8")).toBe("@AGENTS.md\n\nClaude rules.");
    const text = await readFile(shared, "utf8");
    expect(text).toContain("Shared rules.");
    expect(text).not.toContain("Claude rules.");
    expect(text).not.toContain("@AGENTS.md");
  } finally {
    await host.dispose();
  }
});

test("repair rejects another agent's folder even in the same account", async () => {
  const other = await agentDirectory(root, "org-a", "another-agent");
  const file = join(other, "CLAUDE.md");
  await writeFile(file, "Other rules.");
  await rejects(
    runLifecycle(
      prepareClaudeBridge(other, {
        accountDirectory: root,
        organizationId: "org-a",
        agentId: agent.id,
      }),
    ),
    { code: "invalid-config" },
  );
  expect(await readFile(file, "utf8")).toBe("Other rules.");
});

test("adoption rejects legacy skill junctions outside the agent folder", async () => {
  const directory = await agentDirectory(root, "org-a", agent.id);
  const outside = join(root, "outside");
  await mkdir(outside);
  await writeFile(join(outside, "SKILL.md"), "Outside.");
  await mkdir(join(directory, ".opencode/skills"), { recursive: true });
  await symlink(
    outside,
    join(directory, ".opencode/skills/review"),
    process.platform === "win32" ? "junction" : "dir",
  );
  await rejects(runLifecycle(prepareAgentFiles(directory, agent)), { code: "unsafe-path" });
  expect(await readFile(join(outside, "SKILL.md"), "utf8")).toBe("Outside.");
});
