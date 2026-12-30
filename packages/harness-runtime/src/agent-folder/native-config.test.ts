import type { HarnessConfiguration, ManagedSkill } from "@substrate/contracts/harness-runtime";

import { createHarnessHost } from "../host.ts";
import { runLifecycle } from "../native.ts";
import { resolveOrganizationDirectory } from "../paths.ts";
import { saveNativeSkill, scanNativeSkills } from "./native-config.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { ok, rejects } from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const managedSkills: ManagedSkill[] = [
  {
    id: "host-search",
    name: "host-search",
    description: "Search.",
    content: "Search first.",
    installed: true,
  },
];

let root: string;
beforeEach(async () => {
  await mkdir(join(tmpdir(), "opencode"), { recursive: true });
  root = await mkdtemp(join(tmpdir(), "opencode", "harness-test-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const config = (): HarnessConfiguration => ({
  organizationId: "org-a",
  agents: [
    {
      id: "agent-a",
      harness: "codex",
      instructions: "Review only.",
      enabled: true,
      managedSkills,
      tools: null,
    },
  ],
});

describe("native skill files", () => {
  test("scanning a missing native folder is read-only", async () => {
    const directory = await runLifecycle(resolveOrganizationDirectory(root, "org-a"));
    expect(await runLifecycle(scanNativeSkills(directory, "claude"))).toEqual([]);
    expect(await readdir(directory)).toEqual([]);
  });

  test("reads YAML block scalars and preserves unrelated metadata on save", async () => {
    const directory = await runLifecycle(resolveOrganizationDirectory(root, "org-a"));
    const review = join(directory, ".claude/skills/review");
    await mkdir(review, { recursive: true });
    const path = join(review, "SKILL.md");
    await writeFile(
      path,
      "---\nname: review\ndescription: >-\n  Review changes\n  carefully.\nallowed-tools: Read\n---\n\nOriginal body",
    );
    const [skill] = await runLifecycle(scanNativeSkills(directory, "claude"));
    ok(skill);
    expect(skill.description).toBe("Review changes carefully.");
    await runLifecycle(saveNativeSkill(directory, "claude", { ...skill, content: "Updated body" }));
    expect(await readFile(path, "utf8")).toContain("allowed-tools: Read");
    expect((await runLifecycle(scanNativeSkills(directory, "claude")))[0]?.content).toBe(
      "Updated body",
    );
  });
});

test("host scopes local file operations to a safe organization ID", async () => {
  const host = await createHarnessHost({ accountDirectory: root });
  try {
    await host.configure(config());
    await rejects(
      host.scanConfiguration({ organizationId: "../org-a", agentId: "agent-a", harness: "claude" }),
      { code: "invalid-id" },
    );
    await rejects(
      host.saveSkill({
        organizationId: "org-a",
        agentId: "agent-a",
        harness: "claude",
        skill: { id: "../escape", name: "Escape", description: "", content: "unsafe" },
      }),
      { code: "invalid-id" },
    );
    await host.configure({ organizationId: "org-a", agents: [] });
    await rejects(
      host.execute({
        type: "open",
        organizationId: "org-a",
        sessionId: "session-a",
        agentId: "agent-a",
        epoch: 0,
        folder: "main",
        prefix: "",
        mcpServers: [],
      }),
      { code: "agent-not-found" },
    );
  } finally {
    await host.dispose();
  }
});

test("rejects a junction that redirects managed writes outside the organization", async () => {
  const directory = await runLifecycle(resolveOrganizationDirectory(root, "org-a"));
  const other = await runLifecycle(resolveOrganizationDirectory(root, "org-b"));
  await symlink(
    other,
    join(directory, ".claude"),
    process.platform === "win32" ? "junction" : "dir",
  );
  await rejects(
    runLifecycle(
      saveNativeSkill(directory, "claude", {
        id: "escape",
        name: "escape",
        description: "",
        content: "unsafe",
      }),
    ),
    { code: "unsafe-path" },
  );
  expect(await readdir(other)).toEqual([]);
});

test("recreates the host and synchronizes edited actors without replacing local native files", async () => {
  const first = await createHarnessHost({ accountDirectory: root });
  const configuration: HarnessConfiguration = {
    organizationId: "restart-org",
    agents: [
      {
        id: "opencode-agent",
        harness: "opencode",
        instructions: "Initial instructions",
        enabled: true,
        managedSkills,
        tools: null,
      },
      {
        id: "claude-agent",
        harness: "claude",
        instructions: "Initial Claude instructions",
        enabled: true,
        managedSkills,
        tools: null,
      },
    ],
  };
  const scope = {
    organizationId: configuration.organizationId,
    agentId: "opencode-agent",
    harness: "opencode" as const,
  };
  try {
    await first.configure(configuration);
    await first.saveSkill({
      ...scope,
      skill: {
        id: "native-review",
        name: "native-review",
        description: "Native review",
        content: "Saved locally",
      },
    });
    const claude = configuration.agents.find((agent) => agent.id === "claude-agent");
    ok(claude);
    claude.instructions = "Edited Claude instructions";
    await first.configure(configuration);
  } finally {
    await first.dispose();
  }
  const second = await createHarnessHost({ accountDirectory: root });
  try {
    await second.configure(configuration);
    const local = await second.scanConfiguration(scope);
    expect(local.skills.find((skill) => skill.id === "native-review")?.content).toBe(
      "Saved locally",
    );
    for (const skill of managedSkills)
      expect(local.skills.find((item) => item.id === skill.id)?.content).toBe(skill.content);
    const claudePrompt = join(
      root,
      "orgs",
      configuration.organizationId,
      "claude-agent",
      "AGENTS.md",
    );
    expect(await readFile(claudePrompt, "utf8")).toContain("Initial Claude instructions");
    await second.resetDefaults({
      organizationId: configuration.organizationId,
      agentId: "claude-agent",
      harness: "claude",
    });
    expect(await readFile(claudePrompt, "utf8")).toContain("Edited Claude instructions");
    await rejects(
      second.resetDefaults({
        organizationId: configuration.organizationId,
        agentId: "claude-agent",
        harness: "codex",
      }),
      { code: "agent-not-found" },
    );
  } finally {
    await second.dispose();
  }
});

test("a paused agent gets its folder on reset, then keeps the skills saved into it", async () => {
  const host = await createHarnessHost({ accountDirectory: root });
  const skills = [
    {
      id: "local-review",
      name: "local-review",
      description: "Review work",
      content: "Keep evidence.",
    },
  ];
  try {
    for (const harness of ["opencode", "claude", "codex"] as const) {
      const scope = { organizationId: "org-a", agentId: `paused-${harness}`, harness };
      await host.configure({
        organizationId: "org-a",
        agents: [
          {
            id: scope.agentId,
            harness,
            instructions: "Blueprint instructions",
            enabled: false,
            managedSkills,
            tools: null,
          },
        ],
      });
      await rejects(host.scanConfiguration(scope));
      await host.resetDefaults(scope);
      for (const skill of skills) await host.saveSkill({ ...scope, skill });
      const scanned = await host.scanConfiguration(scope);
      for (const skill of skills)
        expect(scanned.skills.find((entry) => entry.id === skill.id)?.content).toBe(skill.content);
    }
  } finally {
    await host.dispose();
  }
});
