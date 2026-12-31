import { harnessConfigurationSchema } from "@substrate/contracts/harness-runtime";

import { DesktopSessionAuthority } from "../../session/desktop-session-authority.ts";
import { createHarnessController } from "./harness-controller.ts";
import { catalogAgent, fixture } from "./test-support.ts";
import { describe, expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

const noMcpServers = { forAgent: async () => [] };
const noWorkspaces = { get: async () => null, set: async () => {} };

const open = {
  type: "open" as const,
  organizationId: "org-1",
  sessionId: "session-1",
  agentId: "agent-1",
  folder: "main" as const,
  epoch: 0,
  prefix: "",
  mcpServers: [],
};

const otherOrganizationAgent = { ...catalogAgent, id: "agent-2", organizationId: "org-2" };

describe("desktop harness authority", () => {
  test("synchronization preserves a definitive worker configuration error", async () => {
    const f = fixture(undefined, [], { agents: [catalogAgent], failConfigure: "invalid-config" });
    await rejects(f.controller.run("synchronize"), { code: "invalid-config" });
  });

  test("workspace switches keep the account's local MCP worker alive", async () => {
    const f = fixture();
    await f.controller.run("synchronize");
    f.setSession({
      user: { id: "user-1", emailVerified: true },
      session: { activeOrganizationId: "org-2" },
    });
    expect(await f.controller.run("synchronize")).toEqual({
      connected: true,
      organizationId: "org-2",
    });
    expect(f.disposed()).toBe(0);
    expect(f.directories).toHaveLength(1);
    expect(f.calls.slice(-2)).toEqual([
      // The previous workspace has no agents here, so it stops serving.
      { method: "configure", value: { organizationId: "org-1", agents: [] } },
      { method: "configure", value: { organizationId: "org-2", agents: [] } },
    ]);
  });
  test("configures each agent in its own organization, whichever one is active", async () => {
    const f = fixture(undefined, [], { agents: [catalogAgent, otherOrganizationAgent] });
    await f.controller.run("synchronize");
    const configured = f.calls.map((call) => harnessConfigurationSchema.parse(call.value));
    expect(
      configured.map(({ organizationId, agents }) => [
        organizationId,
        agents.map((a) => [a.id, a.name, a.organizationName]),
      ]),
    ).toEqual([
      ["org-1", [["agent-1", catalogAgent.name, "Acme"]]],
      // Not the active organization: its name comes from the same catalog read.
      ["org-2", [["agent-2", catalogAgent.name, "Other workspace"]]],
    ]);
    expect(configured[0]?.agents[0]).toMatchObject({
      directoryName: "Acme--Agent",
      sessionTitle: "Acme · Agent",
    });
    expect(configured[1]?.agents[0]).toMatchObject({
      directoryName: "Other workspace--Agent",
      sessionTitle: "Other workspace · Agent",
    });
    expect(
      await f.controller.execute({ ...open, organizationId: "org-2", agentId: "agent-2" }),
    ).toMatchObject({ id: "session-1" });
  });
  test("leaves out agents homed on another desktop", async () => {
    const f = fixture(undefined, [], {
      agents: [catalogAgent, otherOrganizationAgent],
      homedElsewhere: ["agent-2"],
    });
    await f.controller.run("synchronize");
    expect(
      f.calls.map((call) => harnessConfigurationSchema.parse(call.value).organizationId),
    ).toEqual(["org-1"]);
    await rejects(f.controller.execute({ ...open, organizationId: "org-2" }), {
      code: "organization-unavailable",
    });
  });
  test("a failed name lookup only blocks workspaces missing a catalog name", async () => {
    const f = fixture(undefined, [], {
      agents: [catalogAgent, { ...otherOrganizationAgent, organizationId: "org-3" }],
      organizationListStatus: 503,
    });
    await f.controller.run("synchronize");
    await f.controller.execute(open);
    await rejects(f.controller.execute({ ...open, organizationId: "org-3" }), {
      code: "organization-unavailable",
    });
    f.controller.disconnect();
  });
  test("access denial during name lookup still disconnects the worker", async () => {
    const f = fixture(undefined, [], { agents: [catalogAgent], organizationListStatus: 403 });
    await f.controller.run("synchronize");
    f.setAgents([catalogAgent, { ...otherOrganizationAgent, organizationId: "org-3" }]);
    await rejects(f.controller.run("synchronize"), { code: "harness-unavailable" });
    expect(f.disposed()).toBe(1);
  });
  test("billing-locked workspaces do not block healthy agents, even when active", async () => {
    for (const locked of ["org-1", "org-2"]) {
      const healthy = locked === "org-1" ? "org-2" : "org-1";
      const f = fixture(undefined, [], { agents: [catalogAgent, otherOrganizationAgent] });
      f.setAppSettingsStatus(locked, 402);
      expect(await f.controller.run("synchronize")).toEqual({
        connected: true,
        organizationId: "org-1",
      });
      expect(
        f.calls.map((call) => harnessConfigurationSchema.parse(call.value).organizationId),
      ).toEqual([healthy]);
      await f.controller.execute({ ...open, organizationId: healthy });
      await rejects(f.controller.execute({ ...open, organizationId: locked }), {
        code: "organization-unavailable",
      });
      f.controller.disconnect();
    }
  });
  test("workspace failures revoke warm configurations and recover without restarting healthy agents", async () => {
    for (const status of [402, 503]) {
      const f = fixture(undefined, [], { agents: [catalogAgent, otherOrganizationAgent] });
      await f.controller.run("synchronize");
      await f.controller.execute({ ...open, organizationId: "org-2" });
      f.setAppSettingsStatus("org-2", status);
      const before = f.calls.length;
      await f.controller.run("synchronize");
      expect(f.calls.slice(before)).toContainEqual({
        method: "configure",
        value: { organizationId: "org-2", agents: [] },
      });
      await rejects(f.controller.execute({ ...open, organizationId: "org-2" }), {
        code: "organization-unavailable",
      });
      await f.controller.execute(open);
      f.setAppSettingsStatus("org-2");
      await f.controller.run("synchronize");
      expect(
        harnessConfigurationSchema.parse(f.calls.at(-1)!.value).agents.map((a) => a.id),
      ).toEqual(["agent-2"]);
      await f.controller.execute({ ...open, organizationId: "org-2" });
      expect(f.disposed()).toBe(0);
      expect(f.directories).toHaveLength(1);
      f.controller.disconnect();
    }
  });
  test("all billing-locked workspaces stop serving until access returns", async () => {
    const f = fixture(undefined, [], { agents: [catalogAgent, otherOrganizationAgent] });
    await f.controller.run("synchronize");
    for (const organizationId of ["org-1", "org-2"]) f.setAppSettingsStatus(organizationId, 402);
    await f.controller.run("synchronize");
    for (const organizationId of ["org-1", "org-2"]) {
      expect(f.calls).toContainEqual({
        method: "configure",
        value: { organizationId, agents: [] },
      });
      await rejects(f.controller.execute({ ...open, organizationId }), {
        code: "organization-unavailable",
      });
    }
    f.setAppSettingsStatus("org-1");
    await f.controller.run("synchronize");
    await f.controller.execute(open);
    await rejects(f.controller.execute({ ...open, organizationId: "org-2" }), {
      code: "organization-unavailable",
    });
    f.controller.disconnect();
  });
  test("workspace isolation does not suppress authorization failures", async () => {
    const f = fixture(undefined, [], { agents: [catalogAgent, otherOrganizationAgent] });
    await f.controller.run("synchronize");
    f.setAppSettingsStatus("org-2", 403);
    await rejects(f.controller.run("synchronize"), { code: "harness-unavailable" });
    expect(f.disposed()).toBe(1);
    await rejects(f.controller.execute(open), { code: "not-connected" });
  });
  test("interrupted revocation cannot leave the worker serving a removed organization", async () => {
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let holding = false;
    const f = fixture(undefined, [], {
      agents: [catalogAgent, otherOrganizationAgent],
      holdConfigure: async () => {
        if (!holding) return;
        started.resolve();
        await release.promise;
      },
    });
    await f.controller.run("synchronize");
    f.setAgents([catalogAgent]);
    holding = true;
    const revoking = rejects(f.controller.run("synchronize"), { code: "harness-unavailable" });
    await started.promise;
    f.authority.invalidate();
    await revoking;
    expect(f.disposed()).toBe(1);
    holding = false;
    await f.controller.run("synchronize");
    release.resolve();
    await f.controller.execute(open);
    expect(f.disposed()).toBe(1);
    f.controller.disconnect();
  });

  test("a failed workspace revocation disposes the worker rather than serving stale access", async () => {
    const f = fixture(undefined, [], { agents: [catalogAgent, otherOrganizationAgent] });
    await f.controller.run("synchronize");
    f.setAppSettingsStatus("org-2", 402);
    f.setConfigureFailure("invalid-config");
    await rejects(f.controller.run("synchronize"), { code: "invalid-config" });
    expect(f.disposed()).toBe(1);
    await rejects(f.controller.execute(open), { code: "not-connected" });
    f.setConfigureFailure();
    await f.controller.run("synchronize");
    await f.controller.execute(open);
    await rejects(f.controller.execute({ ...open, organizationId: "org-2" }), {
      code: "organization-unavailable",
    });
    f.controller.disconnect();
  });
  test("workspace configuration errors do not block healthy agents and revoke stale sessions", async () => {
    for (const warm of [false, true]) {
      const f = fixture(undefined, [], { agents: [catalogAgent, otherOrganizationAgent] });
      if (warm) await f.controller.run("synchronize");
      f.setConfigureFailure("invalid-config", "org-1");
      await f.controller.run("synchronize");
      expect(f.calls).toContainEqual({
        method: "configure",
        value: { organizationId: "org-1", agents: [] },
      });
      await rejects(f.controller.execute(open), { code: "invalid-config" });
      await f.controller.execute({ ...open, organizationId: "org-2" });
      f.setConfigureFailure();
      await f.controller.run("synchronize");
      await f.controller.execute(open);
      expect(f.disposed()).toBe(0);
      expect(f.directories).toHaveLength(1);
      f.controller.disconnect();
    }
  });
  test("an organization whose agents moved away closes its sessions and stops serving", async () => {
    const f = fixture(undefined, [], { agents: [catalogAgent, otherOrganizationAgent] });
    await f.controller.run("synchronize");
    f.setAgents([catalogAgent]);
    await f.controller.run("synchronize");
    expect(f.calls).toContainEqual({
      method: "configure",
      value: { organizationId: "org-2", agents: [] },
    });
    await rejects(f.controller.execute({ ...open, organizationId: "org-2" }), {
      code: "organization-unavailable",
    });
  });
  test("local configuration uses the agent's organization, not the active one", async () => {
    const f = fixture(undefined, [], { agents: [catalogAgent, otherOrganizationAgent] });
    await f.controller.run("synchronize");
    await f.controller.run("deleteSkill", { harness: "codex", agentId: "agent-2", id: "notes" });
    expect(f.calls.at(-1)).toEqual({
      method: "deleteSkill",
      value: { harness: "codex", agentId: "agent-2", id: "notes", organizationId: "org-2" },
    });
  });
  test("model discovery uses verified organization scope and returns only catalog metadata", async () => {
    const f = fixture();
    await f.controller.run("synchronize");
    expect(await f.controller.run("listModels", { harness: "codex" })).toEqual({
      harness: "codex",
      status: "ready",
      models: [{ id: "gpt-native", name: "Native GPT" }],
    });
    expect(f.calls.at(-1)).toEqual({
      method: "listModels",
      value: { harness: "codex", organizationId: "org-1" },
    });
    await rejects(f.controller.run("listModels", { harness: "codex", organizationId: "org-2" }), {
      code: "harness-unavailable",
    });
  });
  test("quota reads use the verified organization and return only allowances and display accounts", async () => {
    const quota = {
      accounts: [{ label: "Plan", email: "owner@example.com", active: true }],
      pools: [{ poolId: "shared", meters: [{ meterId: "weekly", usedPercent: 35 }] }],
    };
    const f = fixture(undefined, [], { quota });
    await f.controller.run("synchronize");
    expect(await f.controller.run("readQuota", { harness: "codex" })).toEqual(quota);
    expect(f.calls.at(-1)).toEqual({
      method: "readQuota",
      value: { harness: "codex", organizationId: "org-1" },
    });
    await rejects(f.controller.run("readQuota", { harness: "codex", agentId: "agent-1" }), {
      code: "harness-unavailable",
    });
    await rejects(f.controller.run("readQuota", { harness: "codex", organizationId: "org-2" }), {
      code: "harness-unavailable",
    });
  });
  test("quota reads preserve an unavailable snapshot", async () => {
    const f = fixture();
    await f.controller.run("synchronize");
    expect(await f.controller.run("readQuota", { harness: "claude" })).toBeNull();
  });
  test("derives account directory and catalog from verified main requests", async () => {
    const f = fixture();
    expect(await f.controller.run("synchronize")).toEqual({
      connected: true,
      organizationId: "org-1",
    });
    expect(f.directories[0]).toMatch(/^accounts[\\/][a-f0-9]{64}$/);
    expect(f.calls).toEqual([
      {
        method: "configure",
        value: { organizationId: "org-1", agents: [] },
      },
    ]);
    expect(await f.controller.run("status")).toEqual({
      connected: true,
      organizationId: "org-1",
      harnesses: [
        { harness: "codex", available: true, docsUrl: "https://developers.openai.com/codex/cli" },
      ],
    });
  });
  test("configures each catalog agent with the instructions, skills and tools of the enabled apps", async () => {
    const f = fixture(undefined, [], { agents: [catalogAgent] });
    await f.controller.run("synchronize");
    expect(f.calls.map((call) => call.method)).toEqual(["configure"]);
    const { agents } = harnessConfigurationSchema.parse(f.calls[0]!.value);
    const agent = agents[0]!;
    expect(agent.instructions.startsWith("# Substrate workspace")).toBe(true);
    expect(agent.tools?.main).toContain("reply");
    expect(agent.tools?.main).toContain("get_records");
    expect(agent.tools?.main).not.toContain("list_tasks");
    const installed = agent.managedSkills.filter((skill) => skill.installed);
    expect(installed.map((skill) => skill.id)).not.toContain("substrate-tasks");
  });
  test("the worker gets the retry's local tools but cannot receive workspace tools as local ones", async () => {
    const f = fixture(undefined, [], { agents: [catalogAgent] });
    await f.controller.run("synchronize");
    const turnId = crypto.randomUUID();
    const command = {
      type: "turn" as const,
      organizationId: "org-1",
      sessionId: "session-1",
      turnId,
      generation: 1,
      mode: "interactive" as const,
      input: { inputIds: ["item-1"], text: "<turn></turn>" },
      context: { turnId, attempt: 2, localTools: ["search_memory"] },
    };
    await f.controller.execute(command);
    expect(f.calls.at(-1)).toEqual({ method: "execute", value: command });
    await rejects(
      f.controller.execute({ ...command, context: { ...command.context, localTools: ["reply"] } }),
      { code: "invalid-command" },
    );
    expect(f.calls.filter(({ method }) => method === "execute")).toHaveLength(1);
  });
  test("a fresh session cannot replace a requested resume or replay", async () => {
    const f = fixture(undefined, [], { agents: [catalogAgent] });
    await f.controller.run("synchronize");
    for (const options of [
      { requireResume: true },
      { nativeSessionId: "native-1", replayFrom: "start" },
    ] as const)
      await rejects(f.controller.execute({ ...open, fresh: true, ...options }), {
        code: "invalid-command",
      });
    expect(f.calls.some(({ method }) => method === "execute")).toBe(false);
  });
  test("selective cancellation rejects incomplete targets and unserved organizations before dispatch", async () => {
    const f = fixture(undefined, [], { agents: [catalogAgent] });
    await f.controller.run("synchronize");
    const command = {
      type: "cancel-work" as const,
      organizationId: "org-1",
      sessionId: "session-1",
      turnId: crypto.randomUUID(),
      target: { type: "terminal" as const, sessionId: "native-1", terminalId: "term" },
    };
    await rejects(
      f.controller.execute({ ...command, target: { ...command.target, terminalId: "" } }),
      { code: "invalid-command" },
    );
    await rejects(f.controller.execute({ ...command, organizationId: "org-2" }), {
      code: "organization-unavailable",
    });
    await f.controller.execute(command);
    expect(f.calls.filter(({ method }) => method === "execute")).toEqual([
      { method: "execute", value: command },
    ]);
  });
  test("a turn command without a server turn context never reaches the worker", async () => {
    const f = fixture(undefined, [], { agents: [catalogAgent] });
    await f.controller.run("synchronize");
    const turnId = crypto.randomUUID();
    await rejects(
      f.controller.execute({
        type: "turn",
        organizationId: "org-1",
        sessionId: "session-1",
        turnId,
        generation: 1,
        mode: "interactive",
        input: { inputIds: ["item-1"], text: "<turn></turn>" },
        context: { turnId, attempt: 0 },
      }),
      { code: "invalid-command" },
    );
    expect(f.calls.map((call) => call.method)).toEqual(["configure"]);
  });
  test("rejects renderer-selected organizations before fetching a catalog", async () => {
    const f = fixture();
    await rejects(f.controller.run("synchronize", "other-org"), /Invalid harness operation/);
    await rejects(f.controller.run("status", {}), /Invalid harness operation/);
    expect(f.requests()).not.toContain("catalog");
    expect(f.directories).toEqual([]);
  });
  test("concurrent synchronizations share one verified round trip", async () => {
    const f = fixture();
    const results = await Promise.all([
      f.controller.run("synchronize"),
      f.controller.run("synchronize"),
      f.controller.run("synchronize"),
    ]);
    for (const result of results)
      expect(result).toEqual({ connected: true, organizationId: "org-1" });
    expect(f.requests()).toEqual(["session", "membership", "catalog", "session"]);
    expect(f.calls.map((call) => call.method)).toEqual(["configure"]);
    await f.controller.run("synchronize");
    expect(f.requests()).toHaveLength(5);
  });
  test("session commands verify once per generation and again after authority invalidation", async () => {
    const f = fixture();
    await f.controller.run("synchronize");
    const before = f.requests().length;
    await f.controller.execute(open);
    await f.controller.execute({ ...open, sessionId: "session-2" });
    expect(f.requests()).toHaveLength(before);
    f.authority.invalidate();
    await f.controller.execute(open);
    expect(f.requests().slice(before)).toEqual(["session", "membership"]);
  });
  test("revokes a running worker when re-verification fails", async () => {
    const f = fixture();
    await f.controller.run("synchronize");
    f.setSession({
      user: { id: "user-1", emailVerified: false },
      session: { activeOrganizationId: "org-1" },
    });
    await rejects(f.controller.execute(open), /Harness unavailable/);
    expect(f.disposed()).toBe(1);
    expect(f.calls.map((call) => call.method)).toEqual(["configure"]);
  });
  test("a transient verification failure keeps the worker and its sessions", async () => {
    for (const outage of ["network", "server"] as const) {
      const f = fixture();
      await f.controller.run("synchronize");
      f.setOutage(outage);
      await rejects(f.controller.execute(open), { code: "harness-unavailable" });
      await rejects(f.controller.run("synchronize"), {
        code: "harness-unavailable",
      });
      await rejects(f.controller.run("status"), { code: "harness-unavailable" });
      expect(f.disposed()).toBe(0);
      f.setOutage(undefined);
      expect(await f.controller.execute(open)).toMatchObject({ id: "session-1" });
      expect(f.directories).toHaveLength(1);
    }
  });
  test("a transient catalog failure keeps the worker", async () => {
    const f = fixture();
    await f.controller.run("synchronize");
    f.failCatalog(true);
    await rejects(f.controller.run("synchronize"), /Harness unavailable/);
    expect(f.disposed()).toBe(0);
    f.failCatalog(false);
    expect(await f.controller.run("synchronize")).toEqual({
      connected: true,
      organizationId: "org-1",
    });
  });
  test("worker failure releases the renderer queue before a stalled scan returns", async () => {
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const f = fixture(
      () => {
        started.resolve();
        return release.promise;
      },
      [],
      { agents: [catalogAgent], failExecute: "worker-stopped" },
    );
    try {
      await f.controller.run("synchronize");
      const scanning = rejects(
        f.controller.run("scanConfiguration", {
          agentId: "agent-1",
          harness: "codex",
        }),
        { code: "harness-unavailable" },
      );
      await started.promise;
      await rejects(f.controller.execute(open), { code: "worker-stopped" });
      await f.controller.run("synchronize");
      expect(f.directories).toHaveLength(2);
      await scanning;
    } finally {
      release.resolve();
      f.controller.disconnect();
    }
  });

  test("a stopped worker is replaced at the next synchronization", async () => {
    const f = fixture(undefined, [], { failExecute: "worker-stopped" });
    await f.controller.run("synchronize");
    await rejects(f.controller.execute(open), { code: "worker-stopped" });
    await rejects(f.controller.execute(open), { code: "not-connected" });
    await f.controller.run("synchronize");
    expect(f.directories).toHaveLength(2);
  });
  test("shutdown cannot close sessions under another account's authorization", async () => {
    const f = fixture();
    await f.controller.run("synchronize");
    f.setSession({
      user: { id: "user-2", emailVerified: true },
      session: { activeOrganizationId: "org-2" },
    });
    await rejects(f.controller.closeSessions(), { code: "harness-unavailable" });
    expect(f.calls.some(({ method }) => method === "closeOrganization")).toBe(false);
    expect(f.disposed()).toBe(1);
  });

  test("an account change disposes the worker", async () => {
    const f = fixture();
    await f.controller.run("synchronize");
    f.setSession({
      user: { id: "user-2", emailVerified: true },
      session: { activeOrganizationId: "org-1" },
    });
    await f.controller.run("synchronize");
    expect(f.disposed()).toBe(1);
    expect(f.directories).toHaveLength(2);
  });
  test("blocks commands for another organization before the worker", async () => {
    const f = fixture();
    await f.controller.run("synchronize");
    await rejects(f.controller.execute({ ...open, organizationId: "other-org" }), {
      code: "organization-unavailable",
    });
    expect(f.calls.map((call) => call.method)).toEqual(["configure"]);
  });
  test("an agent's organization keeps serving after the session moved to another one", async () => {
    const f = fixture(undefined, [], { agents: [catalogAgent] });
    await f.controller.run("synchronize");
    f.setSession({
      user: { id: "user-1", emailVerified: true },
      session: { activeOrganizationId: "org-2" },
    });
    await f.controller.run("synchronize");
    expect(await f.controller.execute(open)).toMatchObject({ id: "session-1" });
    await f.controller.closeOrganization("org-1");
    expect(f.calls.at(-1)).toEqual({ method: "closeOrganization", value: "org-1" });
    expect(f.disposed()).toBe(0);
  });
  test("a failed native command reports its code and keeps the worker", async () => {
    const f = fixture(undefined, [], { failExecute: "resume-failed" });
    await f.controller.run("synchronize");
    await rejects(f.controller.execute(open), { code: "resume-failed" });
    expect(f.disposed()).toBe(0);
  });
  test("repeated reconnects preserve native and renderer work without sending it twice", async () => {
    const native = Promise.withResolvers<void>();
    const scan = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const f = fixture(
      () => {
        scan.resolve();
        return release.promise;
      },
      [],
      {
        agents: [catalogAgent],
        holdExecute: () => {
          native.resolve();
          return release.promise;
        },
      },
    );
    try {
      await f.controller.run("synchronize");
      const opening = f.controller.execute(open);
      const reading = f.controller.run("scanConfiguration", {
        agentId: "agent-1",
        harness: "codex",
      });
      await Promise.all([native.promise, scan.promise]);
      f.authority.invalidate("reconnect");
      f.authority.invalidate("reconnect");
      release.resolve();
      expect(await opening).toMatchObject({ id: "session-1" });
      expect(await reading).toMatchObject({ agentId: "agent-1" });
      expect(f.disposed()).toBe(0);
      expect(f.calls.map(({ method }) => method).sort()).toEqual([
        "configure",
        "execute",
        "scanConfiguration",
      ]);
    } finally {
      release.resolve();
      f.controller.disconnect();
    }
  });

  test("reconnect denial retires the worker even without a new command", async () => {
    const f = fixture();
    await f.controller.run("synchronize");
    f.revokeMembership("reconnect");
    await rejects(f.authority.verify());
    expect(f.disposed()).toBe(1);
  });

  test("reconnect cannot return a private scan to a changed account", async () => {
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const f = fixture(
      () => {
        started.resolve();
        return release.promise;
      },
      [],
      { agents: [catalogAgent] },
    );
    await f.controller.run("synchronize");
    const reading = rejects(
      f.controller.run("scanConfiguration", {
        agentId: "agent-1",
        harness: "codex",
      }),
      { code: "harness-unavailable" },
    );
    await started.promise;
    f.setSession(
      {
        user: { id: "replacement", emailVerified: true },
        session: { activeOrganizationId: "org-1" },
      },
      "reconnect",
    );
    release.resolve();
    await reading;
    expect(f.disposed()).toBe(1);
  });

  test("a reconnect outage blocks new work and keeps the worker for recovery", async () => {
    const f = fixture();
    try {
      await f.controller.run("synchronize");
      f.setOutage("server", "reconnect");
      await rejects(f.controller.execute(open), { code: "harness-unavailable" });
      expect(f.calls.map(({ method }) => method)).toEqual(["configure"]);
      f.setOutage(undefined, "reconnect");
      expect(await f.controller.execute(open)).toMatchObject({ id: "session-1" });
      expect(f.disposed()).toBe(0);
    } finally {
      f.controller.disconnect();
    }
  });

  test("account replacement releases old host work even when the worker ignores disposal", async () => {
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const f = fixture(undefined, [], {
      holdExecute: () => {
        started.resolve();
        return release.promise;
      },
    });
    try {
      await f.controller.run("synchronize");
      const opening = rejects(f.controller.execute(open), { code: "harness-unavailable" });
      await started.promise;
      f.setSession({
        user: { id: "replacement", emailVerified: true },
        session: { activeOrganizationId: "org-1" },
      });
      await f.controller.run("synchronize");
      await opening;
      release.resolve();
      expect(await f.controller.execute(open)).toMatchObject({ id: "session-1" });
      expect(f.disposed()).toBe(1);
    } finally {
      release.resolve();
      f.controller.disconnect();
    }
  });

  test("disconnect releases a stalled host command before the native response arrives", async () => {
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const f = fixture(undefined, [], {
      holdExecute: () => {
        started.resolve();
        return release.promise;
      },
    });
    await f.controller.run("synchronize");
    const opening = rejects(f.controller.execute(open), { code: "harness-unavailable" });
    await started.promise;
    f.controller.disconnect();
    await opening;
    await f.controller.run("synchronize");
    release.resolve();
    expect(await f.controller.execute(open)).toMatchObject({ id: "session-1" });
    f.controller.disconnect();
  });

  test("interrupt is not queued behind a pending command", async () => {
    const hold = Promise.withResolvers<void>();
    const scan = Promise.withResolvers<void>();
    const executing = Promise.withResolvers<void>();
    const scanStarted = Promise.withResolvers<void>();
    const f = fixture(
      () => {
        scanStarted.resolve();
        return scan.promise;
      },
      [],
      {
        agents: [catalogAgent],
        holdExecute: () => {
          executing.resolve();
          return hold.promise;
        },
      },
    );
    await f.controller.run("synchronize");
    const opening = f.controller.execute(open);
    const scanning = f.controller.run("scanConfiguration", {
      harness: "codex",
      agentId: "agent-1",
    });
    await Promise.all([executing.promise, scanStarted.promise]);
    expect(
      await f.controller.execute({
        type: "interrupt",
        organizationId: "org-1",
        sessionId: "session-1",
        turnId: crypto.randomUUID(),
      }),
    ).toEqual({ stillQueuedInputIds: [] });
    hold.resolve();
    scan.resolve();
    expect(await opening).toMatchObject({ id: "session-1", resumed: false });
    await scanning;
  });
  test("local tool calls reach the registered handler after validation", async () => {
    const received: unknown[] = [];
    const f = fixture(undefined, [], {
      localToolHandler: async (call) => {
        received.push(call);
        return { success: true, data: { saved: true } };
      },
    });
    await f.controller.run("synchronize");
    const local = f.localTools()!;
    const request = {
      tool: "save_handoff" as const,
      sessionId: "session-1",
      organizationId: "org-1",
      agentId: crypto.randomUUID(),
      turn: {
        turnId: crypto.randomUUID(),
        attempt: 1,
      },
      input: { objectives: "Ship it.", openWork: "", references: [] },
    };
    expect(await local(request)).toEqual({ success: true, data: { saved: true } });
    await rejects(local({ ...request, input: { unexpected: true } }));
    expect(received).toEqual([request]);
  });
  test("membership revocation closes the host before any local file operation", async () => {
    const f = fixture();
    await f.controller.run("synchronize");
    f.revokeMembership();
    await rejects(
      f.controller.run("scanConfiguration", { harness: "codex", agentId: "agent-1" }),
      /Harness unavailable/,
    );
    expect(f.disposed()).toBe(1);
    expect(f.calls.map((call) => call.method)).toEqual(["configure"]);
  });
  test("disconnect cancels in-flight synchronization before process creation", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let created = false;
    const connection = {
      backend: "https://api.example.com",
      fetchAPI: async () => {
        await gate;
        return Response.json({
          user: { id: "user", emailVerified: true },
          session: { activeOrganizationId: "org" },
        });
      },
    };
    const controller = createHarnessController({
      ...connection,
      authority: new DesktopSessionAuthority(connection),
      onResult: () => {},
      accountsDirectory: "accounts",
      mcpServers: noMcpServers,
      workspaces: noWorkspaces,
      pickWorkspace: async () => null,
      createWorker: () => {
        created = true;
        throw new Error("Unexpected process");
      },
    });
    const pending = controller.run("synchronize");
    await Promise.resolve();
    controller.disconnect();
    release();
    await rejects(pending, /Harness unavailable/);
    expect(created).toBe(false);
  });
});
