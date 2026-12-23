import type { HarnessAgent } from "@substrate/contracts/harness-runtime";

import { createHarnessHost } from "../host.ts";
import { runLifecycle } from "../native.ts";
import { agentDirectory } from "../paths.ts";
import { prepareAgentFiles } from "./config.ts";
import { prepareClaudeBridge, syncClaudeSkills } from "./shared-layout.ts";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { lstat, mkdir, mkdtemp, readFile, rm, symlink, unlink, writeFile } from "node:fs/promises";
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

test("adopts old Claude instructions and complete skills once, keeping originals", async () => {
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
  expect(await readFile(join(directory, ".agents/skills/review/scripts/check.ps1"), "utf8")).toBe(
    "Write-Output review",
  );
  expect(
    await readFile(
      join(directory, ".agents/legacy/claude-skills/review/scripts/check.ps1"),
      "utf8",
    ),
  ).toBe("Write-Output review");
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
  for (const path of [".opencode/skills/review", ".claude/skills/review"]) {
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

test("Claude links never accept an outside target and stale owned links can be removed", async () => {
  const directory = await agentDirectory(root, "org-a", agent.id);
  await runLifecycle(prepareAgentFiles(directory, { ...agent, harness: "claude" }));
  const outside = join(root, "outside");
  await mkdir(outside);
  await writeFile(join(outside, "SKILL.md"), "Outside.");
  const link = join(directory, ".claude/skills/review");
  await symlink(outside, link, process.platform === "win32" ? "junction" : "dir");
  await rejects(runLifecycle(syncClaudeSkills(directory)), { code: "invalid-config" });
  expect(await readFile(join(outside, "SKILL.md"), "utf8")).toBe("Outside.");
  await unlink(link);
  await mkdir(join(directory, ".agents/skills/review"), { recursive: true });
  await runLifecycle(syncClaudeSkills(directory));
  await rm(join(directory, ".agents/skills/review"), { recursive: true });
  await runLifecycle(syncClaudeSkills(directory));
  await rejects(lstat(link), { code: "ENOENT" });
});

test("Claude-created skills become shared with their assets and survive another configuration", async () => {
  const host = await createHarnessHost({ accountDirectory: root });
  const config = { organizationId: "org-a", agents: [{ ...agent, harness: "claude" as const }] };
  const directory = await agentDirectory(root, "org-a", agent.id);
  const local = join(directory, ".claude/skills/sales-client-onboarding");
  const shared = join(directory, ".agents/skills/sales-client-onboarding");
  try {
    await host.configure(config);
    await mkdir(join(local, "scripts"), { recursive: true });
    await writeFile(join(local, "SKILL.md"), "---\nname: sales-client-onboarding\n---\n\nOnboard.");
    await writeFile(join(local, "scripts/check.ps1"), "original");
    await host.configure(config);
    expect(await readFile(join(shared, "scripts/check.ps1"), "utf8")).toBe("original");
    expect((await lstat(local)).isSymbolicLink()).toBe(true);
    await writeFile(join(local, "scripts/check.ps1"), "updated");
    await host.configure(config);
    expect(await readFile(join(shared, "scripts/check.ps1"), "utf8")).toBe("updated");
    await host.configure({ organizationId: "org-a", agents: [agent] });
    const scan = await host.scanConfiguration({
      organizationId: "org-a",
      agentId: agent.id,
      harness: agent.harness,
    });
    expect(scan.skills.map((skill) => skill.id)).toContain("sales-client-onboarding");
  } finally {
    await host.dispose();
  }
});

test.each(["same", "different"])(
  "a %s Claude skill copy is backed up and the shared version stays active",
  async (variant) => {
    const backups: { path: string; different: unknown }[] = [];
    const host = await createHarnessHost({
      accountDirectory: root,
      log(event, fields) {
        if (event === "harness.agent.claude-skill-backed-up") {
          backups.push({ path: String(fields.backup), different: fields.different });
        }
      },
    });
    const config = { organizationId: "org-a", agents: [{ ...agent, harness: "claude" as const }] };
    const directory = await agentDirectory(root, "org-a", agent.id);
    const local = join(directory, ".claude/skills/review");
    const shared = join(directory, ".agents/skills/review");
    try {
      await host.configure(config);
      for (const path of [local, shared]) {
        await mkdir(path);
        await writeFile(join(path, "SKILL.md"), "---\nname: review\n---\n\nReview.");
        await writeFile(join(path, "notes.md"), path === local ? variant : "same");
      }
      await host.configure(config);
      await host.configure(config);
      expect(backups).toHaveLength(1);
      expect(backups[0]!.different).toBe(variant === "different");
      expect(await readFile(join(directory, backups[0]!.path, "notes.md"), "utf8")).toBe(variant);
      expect(await readFile(join(local, "notes.md"), "utf8")).toBe("same");
      expect((await lstat(local)).isSymbolicLink()).toBe(true);
    } finally {
      await host.dispose();
    }
  },
);

test("Claude skill quarantine requires ownership and moves nested junctions without following them", async () => {
  const directory = await agentDirectory(root, "org-a", agent.id);
  const outside = join(root, "external-project");
  const local = join(directory, ".claude/skills/review");
  await mkdir(local, { recursive: true });
  await mkdir(outside);
  await writeFile(join(local, "SKILL.md"), "---\nname: review\n---\n\nReview.");
  const owner = { accountDirectory: root, organizationId: "org-a", agentId: agent.id };
  await rejects(runLifecycle(syncClaudeSkills(directory, { ...owner, agentId: "other" })), {
    code: "invalid-config",
  });
  await symlink(outside, join(local, "scripts"), process.platform === "win32" ? "junction" : "dir");
  const backups: string[] = [];
  await runLifecycle(
    syncClaudeSkills(directory, owner, (event, fields) => {
      if (event === "harness.agent.claude-skill-quarantined") backups.push(String(fields.backup));
    }),
  );
  expect(backups).toHaveLength(1);
  expect((await lstat(join(directory, backups[0]!, "scripts"))).isSymbolicLink()).toBe(true);
  await rejects(lstat(local), { code: "ENOENT" });
  await rejects(lstat(join(directory, ".agents/skills/review")), { code: "ENOENT" });
});

test("Claude quarantines unexpected entries once and restores only links with shared skills", async () => {
  const directory = await agentDirectory(root, "org-a", agent.id);
  const native = join(directory, ".claude/skills");
  const shared = join(directory, ".agents/skills/review");
  const outside = join(root, "external-project");
  const owner = { accountDirectory: root, organizationId: "org-a", agentId: agent.id };
  await mkdir(shared, { recursive: true });
  await writeFile(join(shared, "SKILL.md"), "---\nname: review\n---\n\nShared.");
  await mkdir(outside);
  await writeFile(join(outside, "SKILL.md"), "Private external instructions");
  await mkdir(join(native, "empty"), { recursive: true });
  await mkdir(join(native, "malformed"));
  await writeFile(join(native, "malformed", "SKILL.md"), "---\nname: [\n---\n\nBroken.");
  await mkdir(join(native, "incomplete"));
  await writeFile(join(native, "incomplete", "notes.txt"), "Save me");
  await mkdir(join(native, "Invalid Name"));
  await writeFile(join(native, "Invalid Name", "SKILL.md"), "Custom");
  await writeFile(join(native, "unexpected"), "Private file");
  await symlink(outside, join(native, "review"), process.platform === "win32" ? "junction" : "dir");
  const backups = new Map<string, string>();
  const sync = () =>
    runLifecycle(
      syncClaudeSkills(directory, owner, (event, fields) => {
        if (event === "harness.agent.claude-skill-quarantined")
          backups.set(String(fields.relativePath), join(directory, String(fields.backup)));
      }),
    );
  await sync();
  expect(backups.size).toBe(6);
  const saved = (name: string) => backups.get(`.claude/skills/${name}`)!;
  expect((await lstat(saved("empty"))).isDirectory()).toBe(true);
  expect(await readFile(join(saved("malformed"), "SKILL.md"), "utf8")).toBe(
    "---\nname: [\n---\n\nBroken.",
  );
  expect(await readFile(join(saved("incomplete"), "notes.txt"), "utf8")).toBe("Save me");
  expect(await readFile(join(saved("Invalid Name"), "SKILL.md"), "utf8")).toBe("Custom");
  expect(await readFile(saved("unexpected"), "utf8")).toBe("Private file");
  expect((await lstat(saved("review"))).isSymbolicLink()).toBe(true);
  expect(await readFile(join(native, "review", "SKILL.md"), "utf8")).toContain("Shared.");
  expect(await readFile(join(outside, "SKILL.md"), "utf8")).toBe("Private external instructions");
  backups.clear();
  await sync();
  expect(backups.size).toBe(0);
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
