import type { DiagnosticLog } from "@substrate/agent-daemon-client/diagnostic-log";
import type { HarnessMcpServer, SkillPackages } from "@substrate/contracts/harness-runtime";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { homedAgents } from "./local-configuration.ts";
import { catalogAgent, fixture } from "./test-support.ts";
import { describe, expect, jest, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const agent = { ...catalogAgent, harness: "opencode" as const };

describe("desktop harness local configuration", () => {
  test("maintenance selects only local agents in catalog order with one pass over settings", () => {
    const agents = Array.from({ length: 100 }, (_, i) => ({ ...agent, id: `agent-${i}` }));
    let reads = 0;
    const runSettings = agents
      .map(({ id }, i) => ({
        get agentId() {
          reads++;
          return id;
        },
        homeDevice: {
          id: "device",
          name: "Desktop",
          online: true,
          current: i % 2 === 0,
          backgroundPaused: false,
          oneTaskAtATime: false,
        },
        proactiveEnabled: true,
      }))
      .reverse();
    expect(homedAgents({ agents, organizations: [], runSettings })).toEqual(
      agents.filter((_, i) => i % 2 === 0),
    );
    expect(reads).toBeLessThanOrEqual(agents.length);
  });

  test("catalog installs use the verified organization and reject renderer paths", async () => {
    const f = fixture(undefined, [], { agents: [agent] });
    try {
      await f.controller.run("synchronize");
      await f.controller.run("installSkillPackage", {
        agentId: agent.id,
        harness: "opencode",
        source: "owner/repository",
        name: "review",
      });
      expect(f.calls.at(-1)).toEqual({
        method: "installSkillPackage",
        value: {
          organizationId: "org-1",
          agentId: agent.id,
          harness: "opencode",
          source: "owner/repository",
          name: "review",
        },
      });
      for (const source of ["../../private", "https://github.com/owner/repo", "C:/private"]) {
        await rejects(
          f.controller.run("installSkillPackage", {
            agentId: agent.id,
            harness: "opencode",
            source,
            name: "review",
          }),
        );
      }
      expect(f.calls.filter((call) => call.method === "installSkillPackage")).toHaveLength(1);
    } finally {
      f.controller.disconnect();
    }
  });

  test("catalog mutations cannot run for an agent homed on another desktop", async () => {
    const f = fixture(undefined, [], { agents: [agent], homedElsewhere: [agent.id] });
    try {
      await f.controller.run("synchronize");
      await rejects(
        f.controller.run("installSkillPackage", {
          agentId: agent.id,
          harness: "opencode",
          source: "owner/repository",
          name: "review",
        }),
        { code: "agent-not-home" },
      );
      await rejects(
        f.controller.run("updateSkillPackages", {
          agentId: agent.id,
          harness: "opencode",
          scheduled: false,
        }),
        { code: "agent-not-home" },
      );
      expect(f.calls.some((call) => call.method === "installSkillPackage")).toBe(false);
      expect(f.calls.some((call) => call.method === "updateSkillPackages")).toBe(false);
    } finally {
      f.controller.disconnect();
    }
  });
  test("the update tick reads skill files and verifies the session only when an update is due", async () => {
    jest.useFakeTimers();
    const day = 24 * 60 * 60_000;
    // The last update ran almost a day ago: the next one is due in 5 minutes.
    const dueAt = Date.now() + 5 * 60_000;
    let updatedAt: number | null = null;
    const f = fixture(undefined, [], {
      agents: [agent],
      skillPackages: () => ({
        skills: [{ name: "review", description: "", source: "owner/repository" }],
        updates: {
          frequency: "daily",
          lastAttemptAt: updatedAt,
          lastSuccessAt: updatedAt ?? dueAt - day,
          error: null,
        },
      }),
    });
    const sessionReads = () => f.requests().filter((request) => request !== "catalog").length;
    const updates = () => f.calls.filter((call) => call.method === "updateSkillPackages").length;
    const scans = () => f.calls.filter((call) => call.method === "scanSkillPackages").length;
    try {
      await f.controller.run("synchronize");
      const before = sessionReads();
      await advanceTimersAsync(4 * 60_000, 1_000);
      expect(sessionReads() - before).toBe(0);
      expect(updates()).toBe(0);
      expect(scans()).toBe(1);
      // The update writes its time into the state, as the worker does.
      for (let second = 0; second < 120 && !updates(); second++) await advanceTimersAsync(1_000);
      updatedAt = Date.now();
      expect(sessionReads() - before).toBe(2);
      expect(updates()).toBe(1);
      // The scheduled update tells the renderer, which no longer needs to poll the scan.
      expect(f.skillsChanges).toEqual([{ organizationId: "org-1", agentId: agent.id }]);
      // One read after the update; the next is due in a day, so the hourly backstop reads again.
      await advanceTimersAsync(54 * 60_000, 10_000);
      expect(updates()).toBe(1);
      expect(scans()).toBe(3);
      await advanceTimersAsync(10 * 60_000, 10_000);
      expect(scans()).toBe(4);
    } finally {
      f.controller.disconnect();
      jest.useRealTimers();
    }
  });

  test("staggered skill changes keep next-tick freshness and share one hourly maintenance wake", async () => {
    jest.useFakeTimers();
    const minute = 60_000;
    const scans: number[] = [];
    const f = fixture(undefined, [], {
      agents: [agent, { ...agent, id: "agent-2", organizationId: "org-2" }],
      skillPackages: () => {
        scans.push(Date.now());
        return {
          skills: [],
          updates: { frequency: "manual", lastAttemptAt: null, lastSuccessAt: null, error: null },
        };
      },
    });
    try {
      await f.controller.run("synchronize");
      await advanceTimersAsync(15 * minute, minute);
      expect(scans).toHaveLength(2);
      await f.controller.run("installSkillPackage", {
        agentId: agent.id,
        harness: "opencode",
        source: "owner/repository",
        name: "review",
      });
      await advanceTimersAsync(minute, minute);
      expect(scans).toHaveLength(3);
      scans.length = 0;
      await advanceTimersAsync(120 * minute, minute);
      expect(scans).toHaveLength(4);
      expect(new Set(scans).size).toBe(2);
      expect(scans[2]! - scans[0]!).toBe(60 * minute);
      expect(f.calls.filter((call) => call.method === "updateSkillPackages")).toHaveLength(0);
    } finally {
      f.controller.disconnect();
      jest.useRealTimers();
    }
  });

  test("an explicit scan replaces the next maintenance scan but not the external-edit backstop", async () => {
    jest.useFakeTimers();
    let frequency: "manual" | "daily" = "manual";
    const f = fixture(undefined, [], {
      agents: [agent],
      skillPackages: () => ({
        skills: [{ name: "review", description: "", source: "owner/repository" }],
        updates: { frequency, lastAttemptAt: null, lastSuccessAt: null, error: null },
      }),
    });
    const scans = () => f.calls.filter((call) => call.method === "scanSkillPackages");
    const updates = () => f.calls.filter((call) => call.method === "updateSkillPackages");
    try {
      await f.controller.run("synchronize");
      await f.controller.run("scanSkillPackages", { agentId: agent.id, harness: agent.harness });
      await advanceTimersAsync(59 * 60_000, 60_000);
      expect(scans()).toHaveLength(1);
      expect(updates()).toHaveLength(0);
      // A user changes updates.json outside the app. The hourly read must still see it.
      frequency = "daily";
      await advanceTimersAsync(60_000, 1_000);
      expect(scans()).toHaveLength(2);
      expect(scans()[1]?.value).toMatchObject({ scheduled: true });
      expect(updates()).toHaveLength(1);
    } finally {
      f.controller.disconnect();
      jest.useRealTimers();
    }
  });

  test("a skill change reads the skill files again on the next tick", async () => {
    jest.useFakeTimers();
    let skills: { name: string; description: string; source: string }[] = [];
    const f = fixture(undefined, [], {
      agents: [agent],
      skillPackages: () => ({
        skills,
        updates: { frequency: "daily", lastAttemptAt: null, lastSuccessAt: null, error: null },
      }),
    });
    const updates = () => f.calls.filter((call) => call.method === "updateSkillPackages").length;
    try {
      await f.controller.run("synchronize");
      await advanceTimersAsync(3 * 60_000, 1_000);
      expect(updates()).toBe(0);
      skills = [{ name: "review", description: "", source: "owner/repository" }];
      await f.controller.run("installSkillPackage", {
        agentId: agent.id,
        harness: "opencode",
        source: "owner/repository",
        name: "review",
      });
      await advanceTimersAsync(60_000, 1_000);
      expect(updates()).toBe(1);
      expect(f.skillsChanges).toEqual([
        { organizationId: "org-1", agentId: agent.id },
        { organizationId: "org-1", agentId: agent.id },
      ]);
    } finally {
      f.controller.disconnect();
      jest.useRealTimers();
    }
  });

  test("a stalled maintenance scan cannot postpone a skill change completed while it was reading", async () => {
    jest.useFakeTimers();
    const stale = Promise.withResolvers<SkillPackages>();
    let scans = 0;
    const f = fixture(undefined, [], {
      agents: [agent],
      skillPackages: () => {
        if (++scans === 1) return stale.promise;
        return {
          skills: [{ name: "review", description: "", source: "owner/repository" }],
          updates: { frequency: "daily", lastAttemptAt: null, lastSuccessAt: null, error: null },
        };
      },
    });
    try {
      await f.controller.run("synchronize");
      await advanceTimersAsync(60_000, 1_000);
      expect(scans).toBe(1);
      await f.controller.run("setSkillUpdateFrequency", {
        agentId: agent.id,
        harness: agent.harness,
        frequency: "daily",
      });
      stale.resolve({
        skills: [],
        updates: { frequency: "manual", lastAttemptAt: null, lastSuccessAt: null, error: null },
      });
      await advanceTimersAsync(60_000, 1_000);
      expect(scans).toBe(2);
      expect(f.calls.filter((call) => call.method === "updateSkillPackages")).toHaveLength(1);
    } finally {
      f.controller.disconnect();
      jest.useRealTimers();
    }
  });

  test("maintenance reports a failed scan without private details and recovers next tick", async () => {
    jest.useFakeTimers();
    const events: Parameters<DiagnosticLog>[] = [];
    let scans = 0;
    const f = fixture(undefined, [], {
      agents: [agent],
      diagnostic: (...entry) => events.push(entry),
      skillPackages: () => {
        if (++scans === 1) throw new Error("private workspace path and token");
        return {
          skills: [],
          updates: { frequency: "manual", lastAttemptAt: null, lastSuccessAt: null, error: null },
        };
      },
    });
    try {
      await f.controller.run("synchronize");
      await advanceTimersAsync(120_000, 1_000);
      expect(events).toEqual([
        ["harness.maintenance.failed", { operation: "scan", code: "unreadable" }],
      ]);
      expect(scans).toBe(2);
      expect(f.calls.filter(({ method }) => method === "updateSkillPackages")).toHaveLength(1);
    } finally {
      f.controller.disconnect();
      jest.useRealTimers();
    }
  });

  test("maintenance never sends a new account's catalog to the previous worker", async () => {
    jest.useFakeTimers();
    const f = fixture(undefined, [], { agents: [agent] });
    try {
      await f.controller.run("synchronize");
      f.setSession({
        user: { id: "user-2", emailVerified: true },
        session: { activeOrganizationId: "org-2" },
      });
      f.setAgents([{ ...agent, id: "agent-2", organizationId: "org-2" }]);
      await advanceTimersAsync(60_000, 1_000);
      expect(f.calls.some(({ method }) => method === "scanSkillPackages")).toBe(false);
      await f.controller.run("synchronize");
      await advanceTimersAsync(60_000, 1_000);
      expect(f.calls).toContainEqual({
        method: "scanSkillPackages",
        value: {
          organizationId: "org-2",
          agentId: "agent-2",
          harness: agent.harness,
          scheduled: true,
        },
      });
    } finally {
      f.controller.disconnect();
      jest.useRealTimers();
    }
  });

  test("a stalled maintenance scan cannot block its replacement worker", async () => {
    jest.useFakeTimers();
    const stale = Promise.withResolvers<SkillPackages>();
    let scans = 0;
    const f = fixture(undefined, [], {
      agents: [agent],
      skillPackages: () => {
        if (++scans === 1) return stale.promise;
        return {
          skills: [{ name: "review", description: "", source: "owner/repository" }],
          updates: { frequency: "daily", lastAttemptAt: null, lastSuccessAt: null, error: null },
        };
      },
    });
    try {
      await f.controller.run("synchronize");
      await advanceTimersAsync(60_000, 1_000);
      expect(scans).toBe(1);
      f.controller.disconnect();
      await f.controller.run("synchronize");
      await advanceTimersAsync(60_000, 1_000);
      expect(scans).toBe(2);
      stale.resolve({
        skills: [],
        updates: { frequency: "manual", lastAttemptAt: null, lastSuccessAt: null, error: null },
      });
      expect(f.calls.filter((call) => call.method === "updateSkillPackages")).toHaveLength(1);
      await advanceTimersAsync(60_000, 1_000);
      expect(scans).toBe(3);
    } finally {
      f.controller.disconnect();
      jest.useRealTimers();
    }
  });

  test("local configuration rejects paths, traversal and organization selection", async () => {
    const f = fixture(undefined, [], { agents: [agent] });
    await f.controller.run("synchronize");
    const before = f.calls.length;
    for (const [method, value] of [
      ["scanConfiguration", { harness: "codex" }],
      ["scanConfiguration", { agentId: "../agent", harness: "codex" }],
      ["scanConfiguration", { agentId: "agent-1", harness: "codex", organizationId: "other-org" }],
      ["scanConfiguration", { agentId: "agent-1", harness: "codex", directory: "C:/other" }],
      ["deleteSkill", { agentId: "agent-1", harness: "codex", id: "../notes" }],
      [
        "saveSkill",
        { agentId: "agent-1", harness: "codex", name: "../notes", description: "", content: "" },
      ],
    ] as const)
      await rejects(f.controller.run(method, value), Error);
    expect(f.calls).toHaveLength(before);
  });

  test("local file operations use the verified active organization", async () => {
    const f = fixture(undefined, [], { agents: [agent] });
    await f.controller.run("synchronize");
    const input = {
      harness: "codex",
      agentId: "agent-1",
      id: "notes",
      name: "Notes",
      description: "",
      content: "Keep notes.",
    };
    await f.controller.run("saveSkill", input);
    expect(f.calls.at(-1)).toEqual({
      method: "saveSkill",
      value: {
        organizationId: "org-1",
        agentId: "agent-1",
        harness: "codex",
        skill: { id: "notes", name: "Notes", description: "", content: "Keep notes." },
      },
    });
    await rejects(
      f.controller.run("deleteSkill", {
        organizationId: "other-org",
        agentId: "agent-1",
        harness: "codex",
        id: "notes",
      }),
      Error,
    );
    expect(f.calls.length).toBe(2);
  });
  test("new configuration uses stable names instead of random database-style IDs", async () => {
    const f = fixture(undefined, [], { agents: [agent] });
    await f.controller.run("synchronize");
    await f.controller.run("saveSkill", {
      harness: "opencode",
      agentId: "agent-1",
      name: "review-context",
      description: "Review context.",
      content: "Read the sources.",
    });
    expect(f.calls.at(-1)?.value).toMatchObject({ skill: { id: "review-context" } });
  });

  test("skills and the working folder of an agent homed elsewhere are not read or changed here", async () => {
    const f = fixture(undefined, [], { agents: [agent], homedElsewhere: [agent.id] });
    await f.controller.run("synchronize");
    const scope = { harness: "opencode", agentId: agent.id } as const;
    for (const [method, value] of [
      ["scanConfiguration", scope],
      ["saveSkill", { ...scope, name: "notes", description: "", content: "Keep notes." }],
      ["deleteSkill", { ...scope, id: "notes" }],
      ["resetDefaults", scope],
      ["chooseWorkspace", { agentId: agent.id }],
      ["clearWorkspace", { agentId: agent.id }],
    ] as const)
      await rejects(f.controller.run(method, value), {
        code: "agent-not-home",
        message: "Edit this agent's skills and MCP connections on its home desktop.",
      });
    expect(f.calls.map((call) => call.method)).toEqual(["configure"]);
  });
  test("a scan returns the folder's skills with the agent's MCP connections", async () => {
    const stored: HarnessMcpServer = {
      id: "local-helper",
      name: "local-helper",
      transport: "stdio",
      command: "node",
      args: ["helper.mjs"],
    };
    const f = fixture(undefined, [stored], { agents: [agent] });
    await f.controller.run("synchronize");
    expect(
      await f.controller.run("scanConfiguration", { harness: "codex", agentId: "agent-1" }),
    ).toEqual({
      organizationId: "org-1",
      agentId: "agent-1",
      harness: "codex",
      skills: [],
      mcpServers: [stored],
      workspace: null,
    });
  });
  test("queued synchronization cannot reopen a disconnected worker", async () => {
    const picked = Promise.withResolvers<string | null>();
    const opened = Promise.withResolvers<void>();
    const f = fixture(undefined, [], {
      agents: [agent],
      pickWorkspace: () => {
        opened.resolve();
        return picked.promise;
      },
    });
    await f.controller.run("synchronize");
    const choosing = rejects(f.controller.run("chooseWorkspace", { agentId: agent.id }));
    await opened.promise;
    const queued = f.controller.run("synchronize");
    f.controller.disconnect();
    picked.resolve(null);
    await choosing;
    await rejects(queued, { code: "harness-unavailable" });
    expect(f.directories).toHaveLength(1);
  });

  test("a new account can synchronize while the previous account's picker is still open", async () => {
    const picked = Promise.withResolvers<string>();
    const opened = Promise.withResolvers<void>();
    const f = fixture(undefined, [], {
      agents: [agent],
      pickWorkspace: () => {
        opened.resolve();
        return picked.promise;
      },
    });
    try {
      await f.controller.run("synchronize");
      const choosing = rejects(f.controller.run("chooseWorkspace", { agentId: agent.id }));
      await opened.promise;
      f.setSession({
        user: { id: "user-2", emailVerified: true },
        session: { activeOrganizationId: "org-2" },
      });
      const result = await f.controller.run("synchronize");
      expect(result.organizationId).toBe("org-2");
      await choosing;
      expect(f.disposed()).toBe(1);
    } finally {
      picked.resolve(process.cwd());
      f.controller.disconnect();
    }
  });

  test("disconnecting during selection leaves the workspace store untouched", async () => {
    const picked = Promise.withResolvers<string>();
    const opened = Promise.withResolvers<void>();
    const f = fixture(undefined, [], {
      agents: [agent],
      accountsDirectory: tmpdir(),
      pickWorkspace: () => {
        opened.resolve();
        return picked.promise;
      },
    });
    await f.controller.run("synchronize");
    const choosing = f.controller.run("chooseWorkspace", { agentId: agent.id });
    await opened.promise;
    f.controller.disconnect();
    picked.resolve(process.cwd());
    await rejects(choosing);
    expect(f.workspaces.size).toBe(0);
  });

  test("a chosen working folder is stored as its real path and shows in the scan", async () => {
    const accounts = await mkdtemp(join(tmpdir(), "substrate-accounts-"));
    const project = await mkdtemp(join(tmpdir(), "substrate-project-"));
    try {
      const f = fixture(undefined, [], {
        agents: [agent],
        accountsDirectory: accounts,
        pickedWorkspace: project,
      });
      await f.controller.run("synchronize");
      await f.controller.run("chooseWorkspace", { agentId: "agent-1" });
      expect(f.workspaces.get("org-1/agent-1")).toBe(await realpath(project));
      expect(
        await f.controller.run("scanConfiguration", { harness: "codex", agentId: "agent-1" }),
      ).toMatchObject({ workspace: await realpath(project) });
      await f.controller.run("clearWorkspace", { agentId: "agent-1" });
      expect(f.workspaces.has("org-1/agent-1")).toBe(false);
    } finally {
      await rm(accounts, { recursive: true, force: true });
      await rm(project, { recursive: true, force: true });
    }
  });
  test("a cancelled dialog keeps the working folder, and Substrate's own folders are refused", async () => {
    const accounts = await mkdtemp(join(tmpdir(), "substrate-accounts-"));
    try {
      const cancelled = fixture(undefined, [], { agents: [agent], accountsDirectory: accounts });
      await cancelled.controller.run("synchronize");
      cancelled.workspaces.set("org-1/agent-1", "C:\\kept");
      await cancelled.controller.run("chooseWorkspace", { agentId: "agent-1" });
      expect(cancelled.workspaces.get("org-1/agent-1")).toBe("C:\\kept");

      const inside = fixture(undefined, [], {
        agents: [agent],
        accountsDirectory: accounts,
        pickedWorkspace: accounts,
      });
      await inside.controller.run("synchronize");
      await rejects(inside.controller.run("chooseWorkspace", { agentId: "agent-1" }), {
        code: "invalid-workspace",
      });
      expect(inside.workspaces.size).toBe(0);
    } finally {
      await rm(accounts, { recursive: true, force: true });
    }
  });
  test("a scan cannot return private configuration after sign-out", async () => {
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const scanning = new Promise<void>((resolve) => {
      started = resolve;
    });
    const f = fixture(
      async () => {
        started();
        await gate;
      },
      [],
      { agents: [agent] },
    );
    await f.controller.run("synchronize");
    const result = f.controller.run("scanConfiguration", { harness: "codex", agentId: "agent-1" });
    await scanning;
    f.controller.disconnect();
    release();
    await rejects(result, /Harness unavailable/);
  });
});
