import { harnessKinds, type HarnessAgent } from "@substrate/contracts/harness-runtime";

import { createHarnessHost } from "../host.ts";
import { runLifecycle } from "../native.ts";
import { agentDirectory } from "../paths.ts";
import { materialize, prepareAgentFiles } from "./config.ts";
import { prepareClaudeBridge, transferLocalSkills } from "./shared-layout.ts";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

let root: string;
const folders = {
  claude: ".claude/skills",
  opencode: ".opencode/skills",
  codex: ".agents/skills",
  antigravity: ".agents/skills",
};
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

test("a failed skill transfer retries on the same harness", async () => {
  await mkdir(join(root, folders.codex), { recursive: true });
  await writeFile(join(root, folders.codex, "local"), "keep");
  const marker = join(root, ".agents/last-harness");
  await writeFile(marker, "codex");
  await writeFile(join(root, ".opencode"), "obstruction");
  await runLifecycle(transferLocalSkills(root, agent));
  expect(await readFile(marker, "utf8")).toBe("codex");
  await rm(join(root, ".opencode"));
  await runLifecycle(transferLocalSkills(root, agent));
  expect(await readFile(join(root, folders.opencode, "local"), "utf8")).toBe("keep");
  expect(await readFile(marker, "utf8")).toBe("opencode");
});

test("harness round trips keep custom instructions and independent native skills", async () => {
  const host = await createHarnessHost({ accountDirectory: root });
  const directory = await agentDirectory(root, "org-a", agent.id);
  try {
    await host.configure({ organizationId: "org-a", agents: [agent] });
    await writeFile(
      join(directory, "AGENTS.md"),
      `${await readFile(join(directory, "AGENTS.md"), "utf8")}\nKeep my rules.\n`,
    );
    let claudeAsset = "Keep this asset.";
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
      const native = join(directory, folders[harness], "review");
      expect((await lstat(native)).isSymbolicLink()).toBe(false);
      if (harness === "opencode") {
        await mkdir(join(native, "references"), { recursive: true });
        await writeFile(join(native, "references/check.md"), "Keep this asset.");
      }
      expect((await host.scanConfiguration(scope)).skills[0]?.content).toBe(
        `Edited through ${harness}`,
      );
      expect(await readFile(join(directory, "AGENTS.md"), "utf8")).toContain("Keep my rules.");
      if (harness === "claude") {
        expect(await readFile(join(directory, "CLAUDE.md"), "utf8")).toBe("@AGENTS.md\n");
        expect(
          await readFile(join(directory, ".claude/skills/review/references/check.md"), "utf8"),
        ).toBe(claudeAsset);
        claudeAsset = "Edited through Claude.";
        await writeFile(join(directory, ".claude/skills/review/references/check.md"), claudeAsset);
        expect(
          await readFile(join(directory, ".agents/skills/review/references/check.md"), "utf8"),
        ).toBe("Keep this asset.");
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
      const source = join(directory, folders[from]);
      const shared = join(directory, folders[to]);
      await mkdir(join(source, "review/scripts"), { recursive: true });
      await writeFile(join(source, "review/SKILL.md"), "---\nname: review\n---\n\nLocal.");
      await writeFile(join(source, "review/scripts/check.sh"), "script", { mode: 0o700 });
      await writeFile(join(source, "notes.txt"), "local notes");
      if (source === shared) {
        await configure(to);
        expect(await readFile(join(shared, "review/scripts/check.sh"), "utf8")).toBe("script");
        expect(await readFile(join(shared, "notes.txt"), "utf8")).toBe("local notes");
        return;
      }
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
      expect((await lstat(join(shared, "review"))).isSymbolicLink()).toBe(false);
      expect((await lstat(join(shared, "review/scripts/check.sh"))).mode & 0o777).toBe(
        (await lstat(join(source, "review/scripts/check.sh"))).mode & 0o777,
      );
    });
  }
}

test("a switch skips redirected skill paths and continues copying other files", async () => {
  const directory = await agentDirectory(root, "org-a", agent.id);
  const host = await createHarnessHost({ accountDirectory: root });
  try {
    await host.configure({ organizationId: "org-a", agents: [{ ...agent, harness: "claude" }] });
    const source = join(directory, ".claude/skills");
    const shared = join(directory, ".opencode/skills");
    const outside = join(root, "outside");
    await mkdir(outside);
    await mkdir(join(source, "review"), { recursive: true });
    await mkdir(shared, { recursive: true });
    await writeFile(join(outside, "private.txt"), "private");
    await writeFile(join(source, "review/notes"), "keep local");
    await mkdir(join(source, "safe/scripts"), { recursive: true });
    await mkdir(join(shared, "safe"));
    await writeFile(join(source, "safe/scripts/run"), "local");
    await symlink(
      outside,
      join(shared, "safe/scripts"),
      process.platform === "win32" ? "junction" : "dir",
    );
    await symlink(
      outside,
      join(source, "safe/private"),
      process.platform === "win32" ? "junction" : "dir",
    );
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
    await rejects(lstat(join(outside, "run")), { code: "ENOENT" });
    await rejects(lstat(join(shared, "safe/private")), { code: "ENOENT" });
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

test("conflicting legacy skills leave both copies intact without blocking startup", async () => {
  const directory = await agentDirectory(root, "org-a", agent.id);
  for (const path of [".opencode/skills/review", ".agents/skills/review"]) {
    await mkdir(join(directory, path), { recursive: true });
    await writeFile(join(directory, path, "SKILL.md"), path);
  }
  await mkdir(join(directory, ".opencode/skills/new"), { recursive: true });
  await writeFile(join(directory, ".opencode/skills/new/SKILL.md"), "New skill.");
  await runLifecycle(prepareAgentFiles(directory, agent));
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
  expect(await readFile(join(directory, ".opencode/skills/review/SKILL.md"), "utf8")).toContain(
    "Current version.",
  );
});

test("OpenCode imports old shared skills only once", async () => {
  const directory = await agentDirectory(root, "org-a", agent.id);
  const skill = ".agents/skills/review";
  await mkdir(join(directory, skill, "scripts"), { recursive: true });
  await writeFile(join(directory, skill, "SKILL.md"), "---\nname: review\n---\n\nReview.");
  const executable = join(directory, skill, "scripts/check.sh");
  await writeFile(executable, "#!/bin/sh\nexit 0\n", { mode: 0o700 });
  await runLifecycle(prepareAgentFiles(directory, agent));
  expect(await readFile(join(directory, ".opencode/skills/review/SKILL.md"), "utf8")).toContain(
    "Review.",
  );
  expect(await Bun.file(join(directory, skill, "SKILL.md")).exists()).toBe(true);
  await rm(join(directory, ".opencode/skills/review"), { recursive: true });
  await runLifecycle(prepareAgentFiles(directory, agent));
  expect(await Bun.file(join(directory, ".opencode/skills/review/SKILL.md")).exists()).toBe(false);
});

test("Claude converts only matching shared links and keeps independent native copies", async () => {
  const directory = await agentDirectory(root, "org-a", agent.id);
  const native = join(directory, ".claude/skills");
  const shared = join(directory, ".agents/skills");
  await mkdir(join(native, "local"), { recursive: true });
  await writeFile(join(native, "local/SKILL.md"), "Local");
  for (const name of ["local", "review", "new", "linked"]) {
    await mkdir(join(shared, name), { recursive: true });
    await writeFile(join(shared, name, "SKILL.md"), "Shared");
  }
  const outside = join(root, "outside");
  await mkdir(outside);
  await writeFile(join(outside, "SKILL.md"), "Outside.");
  const link = join(directory, ".claude/skills/review");
  await symlink(outside, link, process.platform === "win32" ? "junction" : "dir");
  const linked = join(native, "linked");
  await symlink(join(shared, "linked"), linked, process.platform === "win32" ? "junction" : "dir");
  await runLifecycle(prepareAgentFiles(directory, { ...agent, harness: "claude" }));
  expect((await lstat(linked)).isSymbolicLink()).toBe(false);
  expect(await readFile(join(linked, "SKILL.md"), "utf8")).toBe("Shared");
  await writeFile(join(linked, "SKILL.md"), "Edited");
  expect(await readFile(join(shared, "linked/SKILL.md"), "utf8")).toBe("Shared");
  expect((await lstat(link)).isSymbolicLink()).toBe(true);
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
      {
        organizationId: "org-a",
        agents: [
          {
            ...agent,
            harness: "claude",
            managedSkills: [
              {
                id: "review",
                name: "review",
                description: "Review.",
                content: "Managed",
                installed: true,
              },
            ],
          },
        ],
      },
      (event) => warnings.push(event),
    ),
  );
  expect(warnings).toContain("harness.agent.skill-transfer-skipped");
  expect(warnings).toContain("harness.agent.skill-write-failed");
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

test("OpenCode leaves unrelated native junctions alone", async () => {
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
  await runLifecycle(prepareAgentFiles(directory, agent));
  expect((await lstat(join(directory, ".opencode/skills/review"))).isSymbolicLink()).toBe(true);
  expect(await readFile(join(outside, "SKILL.md"), "utf8")).toBe("Outside.");
});
