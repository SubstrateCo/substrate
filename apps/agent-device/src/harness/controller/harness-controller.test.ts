import { harnessConfigurationSchema } from "@substrate/contracts/harness-runtime";

import { catalogAgent, fixture, installId, signInId } from "./test-support.ts";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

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

test("fresh and restarted workers detect harnesses on the first status read without manual sync", async () => {
  const f = fixture();
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const status = await f.controller.run("status", { refresh: false });
      expect(status.harnesses).toMatchObject([{ harness: "codex", available: true }]);
      expect(f.calls.filter((call) => call.method === "configure")).toHaveLength(attempt + 1);
      await f.controller.disconnect();
    }
  } finally {
    await f.controller.disconnect();
  }
});

test("disconnect waits for worker disposal before the daemon can release its data lock", async () => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let disposed = false;
  const f = fixture(undefined, [], {
    async holdDispose() {
      started.resolve();
      await release.promise;
      disposed = true;
    },
  });
  await f.controller.run("synchronize");
  const disposedAtDisconnect = Promise.resolve(f.controller.disconnect()).then(() => disposed);
  await started.promise;
  release.resolve();
  expect(await disposedAtDisconnect).toBe(true);
});

test("a worker termination recovers on status without requiring another manual synchronization", async () => {
  const f = fixture(undefined, [], { failExecute: "worker-stopped" });
  try {
    await f.controller.run("synchronize");
    await rejects(f.controller.execute(open), { code: "worker-stopped" });
    expect((await f.controller.run("status", { refresh: false })).harnesses).toMatchObject([
      { harness: "codex", available: true },
    ]);
    expect(f.directories).toHaveLength(2);
  } finally {
    await f.controller.disconnect();
  }
});

test("install and sign-in polling complete while another worker configuration read is blocked", async () => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const f = fixture(
    async () => {
      started.resolve();
      await release.promise;
    },
    [],
    { agents: [catalogAgent] },
  );
  let scan: Promise<unknown> | undefined;
  try {
    await f.controller.run("synchronize");
    scan = f.controller.run("scanConfiguration", { agentId: catalogAgent.id, harness: "codex" });
    await started.promise;
    expect(await f.controller.run("readInstall", { jobId: installId, cursor: 0 })).toMatchObject({
      jobId: installId,
    });
    expect(await f.controller.run("readSignIn", { loginId: signInId, cursor: 0 })).toMatchObject({
      loginId: signInId,
    });
  } finally {
    release.resolve();
    await scan;
    await f.controller.disconnect();
  }
});
test("synchronization preserves a definitive worker configuration error", async () => {
  const f = fixture(undefined, [], { agents: [catalogAgent], failConfigure: "invalid-config" });
  await rejects(f.controller.run("synchronize"), { code: "invalid-config" });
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
    await f.controller.disconnect();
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
    expect(harnessConfigurationSchema.parse(f.calls.at(-1)!.value).agents.map((a) => a.id)).toEqual(
      ["agent-2"],
    );
    await f.controller.execute({ ...open, organizationId: "org-2" });
    expect(f.disposed()).toBe(0);
    expect(f.directories).toHaveLength(1);
    await f.controller.disconnect();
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
  await f.controller.disconnect();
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
  await f.controller.disconnect();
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
    await f.controller.disconnect();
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
  expect(
    f.controller.run("listModels", { harness: "codex", organizationId: "org-2" }),
  ).rejects.toThrow();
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
  expect(f.catalogRequests()).toBe(0);
  expect(f.directories).toEqual([]);
});
test("a transient catalog failure keeps the worker", async () => {
  const f = fixture();
  await f.controller.run("synchronize");
  f.failCatalog(true);
  await rejects(f.controller.run("synchronize"), /Harness unavailable/);
  await f.controller.run("synchronize").catch(() => undefined);
  expect(f.disposed()).toBe(0);
  f.failCatalog(false);
  expect(await f.controller.run("synchronize")).toEqual({
    connected: true,
    organizationId: "org-1",
  });
});
test("a stopped worker is replaced at the next synchronization", async () => {
  const f = fixture(undefined, [], { failExecute: "worker-stopped" });
  await f.controller.run("synchronize");
  await rejects(f.controller.execute(open), { code: "worker-stopped" });
  await f.controller.execute(open).catch(() => undefined);
  await rejects(f.controller.execute(open), { code: "not-connected" });
  await f.controller.execute(open).catch(() => undefined);
  await f.controller.run("synchronize");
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
test("a failed native command reports its code and keeps the worker", async () => {
  const f = fixture(undefined, [], { failExecute: "resume-failed" });
  await f.controller.run("synchronize");
  await rejects(f.controller.execute(open), { code: "resume-failed" });
  await f.controller.execute(open).catch(() => undefined);
  expect(f.disposed()).toBe(0);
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
