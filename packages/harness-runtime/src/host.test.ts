import {
  type AdapterCapabilities,
  type HarnessAgent,
  type HarnessEvent,
  type McpCredentialRequest,
  type TurnResult,
} from "@substrate/contracts/harness-runtime";

import type { AcpProtocolVersion } from "./acp/api.ts";
import type { AcpDiagnosticFields } from "./acp/connection/diagnostics.ts";
import { openAcpPeerWith } from "./acp/connection/peer.ts";
import { createAcpAdapter } from "./acp/test-support.ts";
import { AcpTranscript } from "./acp/transcript.ts";
import { v1Driver } from "./acp/v1/driver.ts";
import type { AdapterContext, NativeAdapter } from "./adapters/types.ts";
import { prefixFileMinAgeMs, prefixFilePath } from "./agent-folder/prefix-files.ts";
import { HarnessError } from "./errors.ts";
import { createHarnessHost } from "./host.ts";
import type { ConnectNative, HarnessHostOptions, HostClock } from "./host/types.ts";
import { runtimeLimits } from "./limits.ts";
import { runLifecycle } from "./native.ts";
import { startFakeAgent } from "./testing/fake-agent.ts";
import { testToolProvider, type TestBinding } from "./testing/tool-provider.ts";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { Effect } from "effect";
import { rejects } from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const agentId = "ad4f709e-b80e-40f5-80ee-588e1db066e5";
const turnId = "0d6f4c3e-8b4f-4c39-9d7e-3f1c2a5b6e71";
const context: TestBinding = {
  turnId,
  attempt: 1,
};
const capabilities: AdapterCapabilities = {
  steer: false,
  steerEvidence: false,
  compact: false,
  usage: false,
  noAskProfile: true,
  interruptReceipt: false,
};
let root: string;

beforeEach(async () => {
  await mkdir(join(tmpdir(), "opencode"), { recursive: true });
  root = await mkdtemp(join(tmpdir(), "opencode", "harness-host-test-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const tools = { main: ["list_projects", "read_file"] };

function agent(overrides: Partial<HarnessAgent> = {}): HarnessAgent {
  return {
    id: agentId,
    instructions: "Work locally",
    harness: "codex",
    enabled: true,
    managedSkills: [],
    tools,
    ...overrides,
  };
}

interface FakeNative {
  context?: AdapterContext;
  finish?: (result: TurnResult) => void;
  resumes: (string | undefined)[];
  prefix?: string;
}

function fakeNative(steer = false) {
  const state: FakeNative = { resumes: [] };
  const connect: ConnectNative = async (_harness, adapterContext, prefix, resumeId) => {
    state.resumes.push(resumeId);
    if (resumeId === "lost")
      throw new HarnessError("native-request", "missing native session", {
        cause: { code: -32002, data: { sessionId: resumeId } },
      });
    state.context = adapterContext;
    state.prefix = prefix;
    let finish: ((result: TurnResult) => void) | undefined;
    const adapter: NativeAdapter = {
      capabilities: { ...capabilities, steer },
      steer: async () => {},
      nativeSessionId: resumeId ?? "native-new",
      turn: () =>
        new Promise((resolve) => {
          finish = resolve;
          state.finish = resolve;
        }),
      interrupt: async () => ({}),
      respond: async () => {},
      disconnect: async () => finish?.({ status: "failed", error: "closed" }),
    };
    return adapter;
  };
  return { state, connect };
}

async function host(
  options: {
    keepAliveMs?: number;
    interruptGraceMs?: number;
    steer?: boolean;
    connect?: ConnectNative;
    clock?: HostClock;
    credentials?: HarnessHostOptions["credentials"];
    log?: HarnessHostOptions["log"];
    signIn?: HarnessHostOptions["signIn"];
    executionProbe?: HarnessHostOptions["executionProbe"];
  } = {},
) {
  const native = fakeNative(options.steer);
  const events: HarnessEvent[] = [];
  const provider = testToolProvider();
  const created = await createHarnessHost({
    accountDirectory: root,
    connect: options.connect ?? native.connect,
    keepAliveMs: options.keepAliveMs,
    interruptGraceMs: options.interruptGraceMs,
    clock: options.clock,
    tools: provider.provider,
    credentials: options.credentials,
    log: options.log,
    signIn: options.signIn,
    executionProbe: options.executionProbe,
  });
  created.subscribe((event) => events.push(event));
  await created.configure({ organizationId: "org-a", agents: [agent()] });
  return { host: created, native, events, calls: provider.calls };
}

function nextEvent(
  f: { host: Awaited<ReturnType<typeof createHarnessHost>> },
  predicate: (event: HarnessEvent) => boolean,
) {
  return new Promise<HarnessEvent>((resolve) => {
    const unsubscribe = f.host.subscribe((event) => {
      if (!predicate(event)) return;
      unsubscribe();
      resolve(event);
    });
  });
}

function flushMicrotasks() {
  return new Promise<void>((resolve) => setImmediate(resolve));
}

test("host disposal waits for an active terminal sign-in to stop", async () => {
  const stopping = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const done = Promise.withResolvers<boolean>();
  let stopped = false;
  const f = await host({
    signIn: {
      requireAgent: () =>
        Effect.succeed({ harness: "codex", command: "fake", args: [], version: "1" }),
      openPeer: (launch, options) =>
        openAcpPeerWith(launch, options, {
          drivers: [v1Driver],
          cache: new Map<string, AcpProtocolVersion>(),
          spawn: () =>
            startFakeAgent({ authMethods: [{ id: "login", name: "Log in", type: "terminal" }] }),
        }),
      startTerminal: () => ({
        done: Effect.promise(() => done.promise),
        write: () => {},
        cancel: () =>
          Effect.promise(async () => {
            stopping.resolve();
            await release.promise;
            stopped = true;
            done.resolve(false);
          }),
      }),
    },
  });
  try {
    await f.host.signIn({ harness: "codex", methodId: "login" });
    let disposed = false;
    const disposal = f.host.dispose().then(() => {
      disposed = true;
    });
    await stopping.promise;
    await flushMicrotasks();
    expect(disposed).toBe(false);
    release.resolve();
    await disposal;
    expect(stopped).toBe(true);
  } finally {
    release.resolve();
    await f.host.dispose();
  }
});

const open = {
  type: "open" as const,
  organizationId: "org-a",
  sessionId: "session-a",
  agentId,
  folder: "main" as const,
  epoch: 0,
  prefix: "# Managed policy\n",
  mcpServers: [],
};

test("execution instrumentation is default off, scoped to a live turn, and never enters events", async () => {
  for (const enabled of [false, true]) {
    const matches: Parameters<NonNullable<HarnessHostOptions["executionProbe"]>["observe"]>[0][] =
      [];
    const f = await host({
      executionProbe: enabled
        ? { command: ["node", "checks.mjs"], cwd: root, observe: (match) => matches.push(match) }
        : undefined,
    });
    try {
      await f.host.execute(open);
      const adapter = f.native.state.context!;
      if (!enabled) expect(adapter.executionProbe).toBeUndefined();
      let scope: "turn" | "session" = "turn";
      const transcript = new AcpTranscript(adapter, () => scope);
      const secret = "synthetic-secret-not-for-product-events";
      const update = {
        type: "tool" as const,
        toolCallId: "checks",
        created: true,
        kind: "execute",
        rawInput: {
          command: ["node", "--token", secret],
          cwd: join(root, secret),
          description: "Run checks",
        },
        status: "completed" as const,
      };
      transcript.update(update);
      expect(matches).toEqual([]);
      await f.host.execute(turn);
      scope = "session";
      transcript.update(update);
      expect(matches).toEqual([]);
      scope = "turn";
      transcript.update(update);
      if (enabled) {
        expect(matches).toEqual([
          {
            itemId: "checks",
            matched: false,
            status: "completed",
            sessionId: open.sessionId,
            turnId: turn.turnId,
            generation: turn.generation,
          },
        ]);
      } else expect(matches).toEqual([]);
      const completed = nextEvent(f, (event) => event.type === "turn.completed");
      f.native.state.finish!({ status: "completed" });
      await completed;
      transcript.update(update);
      expect(matches).toHaveLength(enabled ? 1 : 0);
      expect(JSON.stringify(f.events)).not.toContain(secret);
      expect(f.events.every((event) => !("execution" in event))).toBe(true);
    } finally {
      await f.host.dispose();
    }
  }
});

test("Claude can run with a malformed native skill and an unavailable backup folder", async () => {
  const f = await host();
  const directory = join(root, "orgs", "org-a", agentId);
  const skill = join(directory, ".claude", "skills", "review");
  try {
    await mkdir(skill, { recursive: true });
    await writeFile(join(skill, "SKILL.md"), "Native instructions");
    await writeFile(join(directory, ".agents", "backups"), "Leave alone");
    await f.host.configure({ organizationId: "org-a", agents: [agent({ harness: "claude" })] });
    await mkdir(join(directory, ".agents/skills/later"), { recursive: true });
    await f.host.execute(open);
    await f.host.execute(turn);
    const completed = nextEvent(f, (event) => event.type === "turn.completed");
    f.native.state.finish!({ status: "completed" });
    expect(await completed).toMatchObject({ result: { status: "completed" } });
    expect(await readFile(join(skill, "SKILL.md"), "utf8")).toBe("Native instructions");
    expect(await readdir(join(directory, ".claude/skills"))).toEqual(["review"]);
  } finally {
    await f.host.dispose();
  }
});

test("an instruction conflict blocks only that agent, including idle reuse, until repaired", async () => {
  const logs: AcpDiagnosticFields[] = [];
  const f = await host({
    log: (event, fields) => {
      if (event === "harness.agent.file-conflict") logs.push(fields);
    },
  });
  const other = { ...open, agentId: crypto.randomUUID(), sessionId: "session-b" };
  const config = {
    organizationId: open.organizationId,
    agents: [agent(), agent({ id: other.agentId })],
  };
  const path = join(root, "orgs", "org-a", agentId, "CLAUDE.md");
  try {
    await f.host.configure(config);
    await f.host.execute(open);
    await writeFile(path, "Private custom rules");
    await rm(join(root, "orgs", "org-a", agentId, ".agents", "shared-layout-v1"));
    const shared = join(root, "orgs", "org-a", agentId, "AGENTS.md");
    await writeFile(shared, "Shared custom rules");
    await f.host.configure(config);
    await rejects(f.host.execute(open), { code: "invalid-config" });
    await f.host.execute(other);
    await f.host.execute({ ...turn, sessionId: other.sessionId });
    const completed = nextEvent(f, (event) => event.type === "turn.completed");
    f.native.state.finish!({ status: "completed" });
    expect(await completed).toMatchObject({
      sessionId: other.sessionId,
      result: { status: "completed" },
    });
    expect(await readFile(path, "utf8")).toBe("Private custom rules");
    expect(await readFile(shared, "utf8")).toBe("Shared custom rules");
    expect(logs[0]).toMatchObject({
      agentId,
      relativePath: "AGENTS.md / CLAUDE.md",
      code: "invalid-config",
    });
    expect(JSON.stringify(logs)).not.toContain("Private custom rules");
    await rm(path);
    expect((await f.host.execute(open)).agentId).toBe(agentId);
    expect(await readFile(shared, "utf8")).toContain("Shared custom rules");
  } finally {
    await f.host.dispose();
  }
});

test("Claude repairs only its managed instructions, preserving custom text and the workspace", async () => {
  const project = await mkdtemp(join(tmpdir(), "opencode", "claude-workspace-"));
  const repairs: AcpDiagnosticFields[] = [];
  const f = await host({
    log: (event, fields) => {
      if (event === "harness.agent.claude-repaired") repairs.push(fields);
    },
  });
  const folder = join(root, "orgs", "org-a", agentId);
  const file = join(folder, "CLAUDE.md");
  const custom = "Private Claude instructions.\r\n";
  const config = { organizationId: open.organizationId, agents: [agent({ harness: "claude" })] };
  try {
    await writeFile(join(project, "CLAUDE.md"), "Project rules");
    await writeFile(file, custom);
    await f.host.configure(config);
    await f.host.execute({ ...open, workspace: project });
    await f.host.configure(config);
    expect(await readFile(file, "utf8")).toBe(`@AGENTS.md\n\n${custom}`);
    expect(await readFile(join(folder, "AGENTS.md"), "utf8")).not.toContain(custom);
    expect(await readFile(join(project, "CLAUDE.md"), "utf8")).toBe("Project rules");
    expect(await readdir(project)).toEqual(["CLAUDE.md"]);
    expect(repairs).toHaveLength(1);
    expect(repairs[0]).toMatchObject({ agentId, relativePath: "CLAUDE.md" });
    expect(JSON.stringify(repairs)).not.toContain("Private Claude");
    const backups = join(folder, ".agents", "backups");
    const [backup] = await readdir(backups);
    expect(await readFile(join(backups, backup!), "utf8")).toBe(custom);
    await writeFile(file, "New notes\n@AGENTS.md\n@AGENTS.md\n");
    await f.host.configure(config);
    expect(await readFile(file, "utf8")).toBe("@AGENTS.md\n\nNew notes\n");
    expect(await readdir(backups)).toHaveLength(2);
    expect(await readFile(join(backups, backup!), "utf8")).toBe(custom);
  } finally {
    await f.host.dispose();
    await rm(project, { recursive: true, force: true });
  }
});

test("a session's host server names the agent and the workspace from its configuration", async () => {
  const native = fakeNative();
  const { provider } = testToolProvider();
  const created = await createHarnessHost({
    accountDirectory: root,
    connect: native.connect,
    tools: {
      ...provider,
      serverFor: ({ agentName, organizationName }) => ({
        ...provider.server,
        title: `${agentName} · ${organizationName}`,
      }),
    },
  });
  try {
    await created.configure({
      organizationId: "org-a",
      agents: [agent({ name: "Scout", organizationName: "Acme" })],
    });
    await created.execute(open);
    expect(native.state.context?.lease?.endpoint?.server.title).toBe("Scout · Acme");
  } finally {
    await created.dispose();
  }
});

test.each(["opencode", "codex", "claude"] as const)(
  "%s uses the named folder for sessions and local skills, across host restarts",
  async (harness) => {
    const id = `${harness}-agent`;
    const configured = agent({
      id,
      harness,
      directoryName: `Acme--${harness} helper`,
      sessionTitle: `Acme · ${harness} helper`,
    });
    const directory = join(
      await realpath(root),
      "orgs",
      "org-a",
      "_agents",
      `acme--${harness}-helper`,
    );
    const f = await host();
    try {
      await f.host.configure({ organizationId: "org-a", agents: [configured] });
      await f.host.saveSkill({
        organizationId: "org-a",
        agentId: id,
        harness,
        skill: { id: "notes", name: "notes", description: "Local notes", content: "Keep these" },
      });
      await f.host.execute({ ...open, agentId: id });
      expect(f.native.state.context).toMatchObject({
        directory,
        sessionTitle: `Acme · ${harness} helper`,
      });
      await f.host.execute({ ...open, agentId: id, sessionId: "keeper", folder: { keeper: true } });
      expect(f.native.state.context?.directory).toBe(
        join(await realpath(root), "orgs", "org-a", "_memory", id),
      );
      expect(f.native.state.context?.sessionTitle).toBe(`Acme · ${harness} helper · Memory`);
    } finally {
      await f.host.dispose();
    }
    const restarted = await host();
    try {
      await restarted.host.configure({
        organizationId: "org-a",
        agents: [{ ...configured, directoryName: "Renamed--Helper" }],
      });
      const skills = await restarted.host.scanConfiguration({
        organizationId: "org-a",
        agentId: id,
        harness,
      });
      expect(skills.skills.map((skill) => skill.id)).toContain("notes");
      await restarted.host.execute({ ...open, agentId: id, nativeSessionId: "native-new" });
      expect(restarted.native.state.context?.directory).toBe(directory);
      expect(restarted.native.state.resumes).toEqual(["native-new"]);
    } finally {
      await restarted.host.dispose();
    }
  },
);

test("legacy folders do not receive native titles when new labels are configured", async () => {
  const f = await host();
  try {
    await f.host.configure({
      organizationId: "org-a",
      agents: [agent({ directoryName: "Acme--Research", sessionTitle: "Acme · Research" })],
    });
    await f.host.execute(open);
    expect(f.native.state.context?.directory).toBe(
      join(await realpath(root), "orgs", "org-a", agentId),
    );
    expect(f.native.state.context?.sessionTitle).toBeUndefined();
  } finally {
    await f.host.dispose();
  }
});

test("a named agent in a user workspace leaves its project files untouched", async () => {
  const project = await mkdtemp(join(tmpdir(), "opencode", "named-workspace-"));
  const f = await host();
  try {
    const id = "named-agent";
    await f.host.configure({
      organizationId: "org-a",
      agents: [agent({ id, directoryName: "Acme--Research", sessionTitle: "Acme · Research" })],
    });
    await f.host.execute({ ...open, agentId: id, workspace: project });
    expect(f.native.state.context).toMatchObject({
      directory: await realpath(project),
      managedDirectory: join(await realpath(root), "orgs", "org-a", "_agents", "acme--research"),
      sessionTitle: "Acme · Research",
    });
    expect(await readdir(project)).toEqual([]);
  } finally {
    await f.host.dispose();
    await rm(project, { recursive: true, force: true });
  }
});

test("old prefix files go at start and when their last session closes", async () => {
  const folder = join(root, "orgs", "org-a", agentId);
  const prefixes = join(folder, ".substrate", "prefixes");
  await mkdir(prefixes, { recursive: true });
  const old = async (prefix: string) => {
    const file = join(folder, prefixFilePath(prefix));
    await writeFile(file, prefix);
    const at = (Date.now() - 2 * prefixFileMinAgeMs) / 1000;
    await utimes(file, at, at);
  };
  await old("stale");
  const f = await host();
  try {
    await flushMicrotasks();
    await f.host.execute(open);
    await old(open.prefix);
    const other = { ...open, sessionId: "session-b", prefix: "# Other\n" };
    await f.host.execute(other);
    await f.host.execute({ type: "close", organizationId: "org-a", sessionId: other.sessionId });
    for (let index = 0; index < 5; index++) await flushMicrotasks();
    expect(await readdir(prefixes)).toEqual([prefixFilePath(open.prefix).split("/").at(-1)!]);
    await f.host.execute({ type: "close", organizationId: "org-a", sessionId: open.sessionId });
    for (let wait = 0; wait < 50 && (await readdir(prefixes)).length; wait++)
      await new Promise((resolve) => setTimeout(resolve, 10));
    expect(await readdir(prefixes)).toEqual([]);
  } finally {
    await f.host.dispose();
  }
});

test("keeper folders isolate instructions, tools and model choice", async () => {
  const f = await host();
  try {
    for (const memoryModel of ["small-model", undefined]) {
      await f.host.configure({
        organizationId: "org-a",
        agents: [
          agent({
            model: "main-model",
            memoryModel,
            tools: { ...tools, keeper: ["read_file"] },
          }),
        ],
      });
      await f.host.execute({
        ...open,
        sessionId: `keeper-${memoryModel ?? "default"}`,
        folder: { keeper: true },
        prefix: "",
      });
      expect(f.native.state.context?.directory).toBe(
        join(await realpath(root), "orgs", "org-a", "_memory", agentId),
      );
      expect(f.native.state.context?.model).toBe(memoryModel ?? "main-model");
      expect(f.native.state.context?.lease?.endpoint?.tools).toEqual(["read_file"]);
      const instructions = await readFile(
        join(f.native.state.context!.directory, "AGENTS.md"),
        "utf8",
      );
      expect(instructions).not.toContain("Work locally");
    }
  } finally {
    await f.host.dispose();
  }
});
const turn = {
  type: "turn" as const,
  organizationId: "org-a",
  sessionId: "session-a",
  turnId,
  generation: 1,
  mode: "interactive" as const,
  input: { inputIds: ["item-1"], text: "<turn></turn>" },
  context,
};

test("catalog installs and removals cannot change files during a live turn", async () => {
  const f = await host();
  const scope = { organizationId: "org-a", agentId, harness: "codex" as const };
  try {
    await f.host.execute(open);
    await f.host.execute(turn);
    await rejects(
      f.host.installSkillPackage({
        ...scope,
        source: "owner/repo",
        name: "review",
      }),
      { code: "turn-active" },
    );
    await rejects(f.host.removeSkillPackage({ ...scope, name: "review" }), { code: "turn-active" });
    expect(f.events.filter((event) => event.type === "session.closed")).toHaveLength(0);
    const completed = nextEvent(f, (event) => event.type === "turn.completed");
    f.native.state.finish!({ status: "completed" });
    await completed;
    expect(f.events.find((event) => event.type === "turn.completed")).toMatchObject({
      result: { status: "completed" },
    });
  } finally {
    await f.host.dispose();
  }
});

test("catalog configuration rejects a different harness before touching its files", async () => {
  const f = await host();
  try {
    await rejects(
      f.host.scanSkillPackages({
        organizationId: "org-a",
        agentId,
        harness: "claude",
      }),
      { code: "invalid-harness" },
    );
  } finally {
    await f.host.dispose();
  }
});

test("catalog packages cannot take a managed skill name even while it is disabled", async () => {
  const f = await host();
  try {
    await f.host.configure({
      organizationId: "org-a",
      agents: [
        agent({
          managedSkills: [
            {
              id: "reserved-guide",
              name: "reserved-guide",
              description: "",
              content: "",
              installed: false,
            },
          ],
        }),
      ],
    });
    await rejects(
      f.host.installSkillPackage({
        organizationId: "org-a",
        agentId,
        harness: "codex",
        source: "owner/repo",
        name: "reserved-guide",
      }),
      { code: "invalid-skill" },
    );
    expect(
      (await f.host.scanConfiguration({ organizationId: "org-a", agentId, harness: "codex" }))
        .skills,
    ).toEqual([]);
  } finally {
    await f.host.dispose();
  }
});

test("the host can stop one listed terminal without interrupting its parent or accepting stale controls", async () => {
  const target = { type: "terminal" as const, sessionId: "fake-session-1", terminalId: "logs" };
  const peer = startFakeAgent({
    protocolVersions: [2],
    defaultTurn: [
      {
        v2Update: {
          sessionUpdate: "terminal_update",
          terminalId: "logs",
          capabilities: { cancel: {} },
        },
      },
      { state: { state: "running", background: [{ type: "terminal", terminalId: "logs" }] } },
      { usage: { used: 10, size: 100 } },
      { waitForRelease: true },
      { state: { state: "running", background: [] } },
      { text: "Finished normally" },
    ],
  });
  const f = await host({
    connect: async (harness, adapterContext) =>
      createAcpAdapter(
        {
          launch: { harness, command: "fake", args: [], version: "1" },
          prefixChannel: "instructions",
          prefix: "",
          context: adapterContext,
        },
        { spawn: () => peer, cache: new Map<string, AcpProtocolVersion>() },
      ),
  });
  const scope = { organizationId: turn.organizationId, sessionId: turn.sessionId };
  const command = { type: "cancel-work" as const, ...scope, turnId, target };
  try {
    await f.host.execute(open);
    const received = nextEvent(f, (event) => event.type === "usage.updated");
    await f.host.execute(turn);
    await received;
    const inspect = { type: "inspect-session" as const, ...scope };
    expect(await f.host.execute(inspect)).toMatchObject({ turnId, cancellable: [target] });
    const stale = { ...scope, turnId, generation: turn.generation - 1 };
    await rejects(f.host.execute({ ...command, ...stale }), { code: "turn-not-live" });
    await rejects(
      f.host.execute({ type: "steer", ...stale, inputId: crypto.randomUUID(), text: "Stop" }),
      { code: "turn-not-live" },
    );
    await rejects(f.host.execute({ type: "interrupt", ...stale }), { code: "no-live-turn" });
    await rejects(f.host.execute({ ...command, organizationId: "org-b" }), {
      code: "not-connected",
    });
    await rejects(f.host.execute({ ...command, turnId: crypto.randomUUID() }), {
      code: "turn-not-live",
    });
    await rejects(
      f.host.execute({
        type: "steer",
        ...scope,
        turnId: crypto.randomUUID(),
        inputId: crypto.randomUUID(),
        text: "Stop",
      }),
      { code: "turn-not-live" },
    );
    await rejects(f.host.execute({ ...command, target: { ...target, sessionId: "foreign" } }), {
      code: "unsupported-capability",
    });
    await f.host.execute(command);
    expect((await f.host.execute(inspect)).cancellable).toEqual([]);
    const completed = nextEvent(f, (event) => event.type === "turn.completed");
    peer.release();
    expect(await completed).toMatchObject({ result: { status: "completed" } });
    await rejects(f.host.execute(command), { code: "turn-not-live" });
    expect(peer.record.calls.filter((call) => call.method.endsWith("/cancel"))).toEqual([
      {
        method: "terminal/cancel",
        params: { sessionId: target.sessionId, terminalId: target.terminalId },
      },
    ]);
  } finally {
    await f.host.dispose();
  }
});

test("inspection reads only the open session in its own organization", async () => {
  const native = fakeNative();
  let probes = 0;
  const f = await host({
    connect: async (...args) => ({
      ...(await native.connect(...args)),
      inspect: async () => {
        probes++;
        return {
          status: { status: "open" as const, state: { state: "running" as const } },
          turnId,
          cancellable: [{ type: "subagent" as const, sessionId: "stale" }],
          cursors: [],
        };
      },
    }),
  });
  const inspect = {
    type: "inspect-session" as const,
    organizationId: open.organizationId,
    sessionId: open.sessionId,
  };
  try {
    await rejects(f.host.execute(inspect), { code: "not-connected" });
    await f.host.execute(open);
    await rejects(f.host.execute({ ...inspect, organizationId: "org-b" }), {
      code: "not-connected",
    });
    expect(await f.host.execute(inspect)).toEqual({
      status: { status: "open", state: { state: "running" } },
      cancellable: [],
      cursors: [],
    });
    expect(probes).toBe(1);
    expect(f.events.some((event) => event.type === "turn.completed")).toBe(false);
  } finally {
    await f.host.dispose();
  }
});

test("explicit replay requires an existing native session and never creates a substitute", async () => {
  const f = await host();
  const replay = { ...open, replayFrom: "start" as const };
  try {
    await rejects(f.host.execute({ ...replay, nativeSessionId: "lost" }));
    expect(f.native.state.resumes).toEqual(["lost"]);
    await f.host.execute({ ...replay, nativeSessionId: "existing" });
    expect(f.native.state.context?.replayFrom).toBe("start");
    await rejects(f.host.execute({ ...replay, nativeSessionId: "existing" }), {
      code: "session-conflict",
    });
    expect(f.native.state.resumes).toEqual(["lost", "existing"]);
  } finally {
    await f.host.dispose();
  }
});

test("reusing a session reports the latest command capabilities", async () => {
  const native = fakeNative();
  let compact = false;
  const f = await host({
    connect: async (...args) => ({
      ...(await native.connect(...args)),
      get capabilities() {
        return { ...capabilities, compact };
      },
    }),
  });
  try {
    expect((await f.host.execute(open)).capabilities.compact).toBe(false);
    compact = true;
    expect((await f.host.execute(open)).capabilities.compact).toBe(true);
    expect(native.state.resumes).toHaveLength(1);
  } finally {
    await f.host.dispose();
  }
});

test("MCP calls are accepted only while a turn is bound to the session", async () => {
  const f = await host();
  const client = new Client({ name: "host-test", version: "1" });
  try {
    await f.host.execute(open);
    const lease = await runLifecycle(f.native.state.context!.lease!.http());
    await client.connect(
      new StreamableHTTPClientTransport(new URL(lease.url), {
        requestInit: { headers: { Authorization: `Bearer ${lease.token}` } },
      }),
    );
    const call = () => client.callTool({ name: "list_projects", arguments: {} });
    expect((await call()).isError).toBe(true);
    await f.host.execute(turn);
    expect((await call()).isError).toBeFalsy();
    expect(f.calls.map((entry) => entry.binding)).toEqual([context]);
    const completed = nextEvent(f, (event) => event.type === "turn.completed");
    f.native.state.finish!({ status: "completed", consumedInputIds: ["item-1"] });
    await completed;
    expect((await call()).isError).toBe(true);
    expect(f.calls).toHaveLength(1);
  } finally {
    await client.close();
    await f.host.dispose();
  }
});

test("changing the folder's tools renews the lease; other folders' tools and managed skills do not", async () => {
  const f = await host();
  try {
    await f.host.execute(open);
    const old = f.native.state.context!.lease!.endpoint!;
    expect(old.tools).not.toContain("read_private");
    const skill = { id: "s", name: "s", description: "", content: "", installed: true };
    await f.host.configure({
      organizationId: "org-a",
      agents: [agent({ managedSkills: [skill], tools: { ...tools, keeper: [] } })],
    });
    expect(old.touch()).toBe(true);
    await f.host.configure({
      organizationId: "org-a",
      agents: [agent({ tools: { ...tools, main: [...tools.main, "read_private"] } })],
    });
    expect(old.touch()).toBe(false);
    await f.host.execute(open);
    const endpoint = f.native.state.context!.lease!.endpoint!;
    expect(endpoint.tools).toContain("read_private");
    await f.host.configure({ organizationId: "org-a", agents: [agent()] });
    expect(endpoint.touch()).toBe(false);
  } finally {
    await f.host.dispose();
  }
});

test("turn events carry the turn; session-scoped native output and the result do not mix", async () => {
  const f = await host();
  try {
    await f.host.execute(open);
    await f.host.execute(turn);
    f.native.state.context!.emit({ type: "text", text: "ours" });
    f.native.state.context!.emit({ type: "text", text: "native" }, "session");
    const completed = nextEvent(f, (event) => event.type === "turn.completed");
    f.native.state.finish!({ status: "completed", consumedInputIds: ["item-1"] });
    await completed;
    f.native.state.context!.emit({ type: "text", text: "after" });
    expect(f.events.map((event) => [event.type, event.turnId])).toEqual([
      ["turn.started", turnId],
      ["text", turnId],
      ["text", null],
      ["turn.completed", turnId],
      ["text", null],
    ]);
    expect(f.events.find((event) => event.type === "turn.completed")).toMatchObject({
      result: { status: "completed", consumedInputIds: ["item-1"] },
      generation: 1,
    });
  } finally {
    await f.host.dispose();
  }
});

test("a turn whose context the provider does not bind is rejected before it starts", async () => {
  const f = await host();
  try {
    await f.host.execute(open);
    await rejects(
      f.host.execute({ ...turn, context: { ...context, turnId: crypto.randomUUID() } }),
      { code: "invalid-turn-context" },
    );
    expect(f.events.some((event) => event.type === "turn.started")).toBe(false);
  } finally {
    await f.host.dispose();
  }
});

test("a second turn while one is live is rejected", async () => {
  const f = await host();
  try {
    await f.host.execute(open);
    await f.host.execute(turn);
    await rejects(f.host.execute(turn), { code: "turn-active" });
  } finally {
    await f.host.dispose();
  }
});

test("an open of a session that closes after its live turn waits with session-closing", async () => {
  const f = await host();
  try {
    await f.host.execute(open);
    await f.host.execute(turn);
    await f.host.configure({
      organizationId: "org-a",
      agents: [agent({ instructions: "Work elsewhere" })],
    });
    await rejects(f.host.execute(open), { code: "session-closing" });
  } finally {
    await f.host.dispose();
  }
});

test("concurrent opens and a warm follow-up share one native launch; a cold resume adds one", async () => {
  const f = await host();
  try {
    const [first, concurrent] = await Promise.all([f.host.execute(open), f.host.execute(open)]);
    expect(concurrent.nativeSessionId).toBe(first.nativeSessionId);
    expect(new Set([first.disposition, concurrent.disposition])).toEqual(
      new Set(["created", "reused"]),
    );
    const followUp = { ...open, nativeSessionId: first.nativeSessionId };
    expect((await f.host.execute(followUp)).disposition).toBe("reused");
    expect(f.native.state.resumes).toEqual([undefined]);
    await f.host.execute({ ...open, type: "close" });
    expect((await f.host.execute(followUp)).disposition).toBe("resumed");
    expect(f.native.state.resumes).toEqual([undefined, first.nativeSessionId]);
  } finally {
    await f.host.dispose();
  }
});

test("open keeps session prefixes out of shared instructions and reports failed resumes", async () => {
  const f = await host();
  try {
    await f.host.configure({ organizationId: "org-a", agents: [agent({ harness: "opencode" })] });
    const ref = await f.host.execute({ ...open, nativeSessionId: "lost" });
    expect(ref).toMatchObject({
      nativeSessionId: "native-new",
      resumed: false,
      disposition: "fallback",
    });
    const reused = await f.host.execute({ ...open, nativeSessionId: ref.nativeSessionId });
    expect(reused.disposition).toBe("reused");
    expect(f.native.state.resumes).toEqual(["lost", undefined]);
    const instructions = await readFile(join(root, "orgs", "org-a", agentId, "AGENTS.md"), "utf8");
    expect(instructions).not.toContain("# Managed policy");
    expect(instructions).toContain("Work locally");
    await rejects(
      f.host.execute({
        ...open,
        sessionId: "session-b",
        nativeSessionId: "lost",
        requireResume: true,
      }),
      { code: "resume-failed" },
    );
    expect(f.native.state.resumes).toEqual(["lost", undefined, "lost"]);
  } finally {
    await f.host.dispose();
  }
});

for (const code of ["native-auth-required", "process-exit", "invalid-protocol"] as const)
  test(`a ${code} during resume never silently starts a fresh session`, async () => {
    const attempts: (string | undefined)[] = [];
    const f = await host({
      connect: async (_harness, _context, _prefix, resumeId) => {
        attempts.push(resumeId);
        throw new HarnessError(code, "private error");
      },
    });
    try {
      await rejects(f.host.execute({ ...open, nativeSessionId: "native-1" }), { code });
      expect(attempts).toEqual(["native-1"]);
    } finally {
      await f.host.dispose();
    }
  });

test("a native ACP resume lock keeps its safe code even when resume is required", async () => {
  const f = await host({
    connect: (harness, context, prefix, resumeId) =>
      createAcpAdapter(
        {
          launch: { harness, command: "fake", args: [], version: "1" },
          context,
          prefix,
          prefixChannel: "instructions",
          resumeId,
        },
        {
          spawn: () =>
            startFakeAgent({
              protocolVersions: [2],
              v2: { openError: { code: -32603, message: "SQLITE_LOCKED: private table" } },
            }),
          cache: new Map<string, AcpProtocolVersion>(),
        },
      ),
  });
  try {
    for (const requireResume of [false, true])
      await rejects(f.host.execute({ ...open, nativeSessionId: "native-1", requireResume }), {
        code: "native-database-locked",
        message: "The native runtime database is locked.",
      });
    expect(f.events.some((event) => event.type === "turn.started")).toBe(false);
  } finally {
    await f.host.dispose();
  }
});

test("runtime diagnostics correlate adapter work and preserve failures without content", async () => {
  const entries: { event: string; fields: AcpDiagnosticFields }[] = [];
  const native = fakeNative();
  const f = await host({
    log: (event, fields) => entries.push({ event, fields }),
    connect: async (...args) => {
      const adapter = await native.connect(...args);
      return {
        ...adapter,
        turn: async () => {
          args[1].log?.("test.adapter", {});
          throw new HarnessError("native-request", "private prompt and credentials");
        },
      };
    },
  });
  try {
    await f.host.execute(open);
    const completed = nextEvent(f, (event) => event.type === "turn.completed");
    await f.host.execute(turn);
    await completed;
    expect(entries).toContainEqual({
      event: "test.adapter",
      fields: expect.objectContaining({
        sessionId: open.sessionId,
        turnId,
        generation: turn.generation,
      }),
    });
    expect(entries).toContainEqual({
      event: "harness.turn.failed",
      fields: expect.objectContaining({
        sessionId: open.sessionId,
        turnId,
        code: "native-request",
      }),
    });
    expect(JSON.stringify(entries)).not.toContain("private prompt and credentials");
  } finally {
    await f.host.dispose();
  }
});

test("reopening after a restart keeps the agent's own edits to its instructions file", async () => {
  const file = join(root, "orgs", "org-a", agentId, "AGENTS.md");
  const first = await host();
  try {
    await first.host.execute(open);
    await writeFile(file, `${await readFile(file, "utf8")}\n## Learned\n\nPrefer short replies.\n`);
  } finally {
    await first.host.dispose();
  }
  const second = await host();
  try {
    await second.host.configure({
      organizationId: "org-a",
      agents: [agent({ instructions: "Work carefully" })],
    });
    await second.host.execute(open);
    const instructions = await readFile(file, "utf8");
    expect(instructions).toContain("Work carefully");
    expect(instructions).not.toContain("Work locally");
    expect(instructions.endsWith("\n## Learned\n\nPrefer short replies.\n")).toBe(true);
  } finally {
    await second.host.dispose();
  }
});

test("a session with a working folder works there and keeps its own folder as an extra root", async () => {
  const f = await host();
  const project = await mkdtemp(join(tmpdir(), "opencode", "harness-project-"));
  try {
    const instructions = join(await realpath(root), "orgs", "org-a", agentId, "AGENTS.md");
    await writeFile(
      instructions,
      `${await readFile(instructions, "utf8")}\nKeep custom workspace rules.\n`,
    );
    await f.host.execute({ ...open, workspace: project });
    const folder = join(await realpath(root), "orgs", "org-a", agentId);
    expect(f.native.state.context).toMatchObject({
      directory: await realpath(project),
      managedDirectory: folder,
    });
    await rejects(readFile(join(project, "AGENTS.md"), "utf8"), { code: "ENOENT" });
    expect(await readFile(join(folder, "AGENTS.md"), "utf8")).toContain("Work locally");
    expect(f.native.state.prefix).toContain("Work locally");
    expect(f.native.state.prefix).toContain("Keep custom workspace rules.");
  } finally {
    await f.host.dispose();
    await rm(project, { recursive: true, force: true });
  }
});

test("an instructions-file harness keeps the plain prefix in a working folder", async () => {
  const f = await host();
  const project = await mkdtemp(join(tmpdir(), "opencode", "harness-project-"));
  try {
    await f.host.configure({ organizationId: "org-a", agents: [agent({ harness: "opencode" })] });
    await f.host.execute({ ...open, workspace: project });
    expect(f.native.state.prefix).toBe("# Managed policy\n");
  } finally {
    await f.host.dispose();
    await rm(project, { recursive: true, force: true });
  }
});

test("a working folder that is missing or overlaps Substrate's folders is rejected", async () => {
  const f = await host();
  try {
    for (const workspace of [join(root, "missing"), join(root, "orgs"), tmpdir(), "relative"])
      await rejects(f.host.execute({ ...open, workspace }), { code: "invalid-workspace" });
  } finally {
    await f.host.dispose();
  }
});

test("a changed working folder reopens the session", async () => {
  const f = await host();
  const project = await mkdtemp(join(tmpdir(), "opencode", "harness-project-"));
  try {
    await f.host.execute({ ...open, nativeSessionId: "native-1" });
    await f.host.execute({ ...open, nativeSessionId: "native-1", workspace: project });
    expect(f.native.state.resumes).toEqual(["native-1", "native-1"]);
    expect(f.native.state.context?.directory).toBe(await realpath(project));
    expect(closedEvents(f.events)).toEqual([["session-a", "closed"]]);
  } finally {
    await f.host.dispose();
    await rm(project, { recursive: true, force: true });
  }
});

test("the reaper keeps four recent idle sessions warm across a five-minute pause", async () => {
  const clock = manualClock();
  const f = await host({ clock: clock.clock });
  try {
    await f.host.execute(open);
    await f.host.execute(turn);
    for (const sessionId of ["a", "b", "c", "d", "e"]) {
      clock.advance(1);
      await f.host.execute({ ...open, sessionId });
    }
    clock.advance(1);
    await f.host.execute({ ...open, sessionId: "a" });
    const reaped = nextEvent(f, (event) => event.type === "session.closed");
    clock.advance(5 * 60_000);
    await reaped;
    await flushMicrotasks();
    expect(closedEvents(f.events)).toEqual([["b", "idle"]]);
    await f.host.execute({ ...open, sessionId: "a" });
    expect(f.native.state.resumes).toHaveLength(6);
  } finally {
    await f.host.dispose();
  }
});

test("the reaper excludes native compaction after turn completion from LRU and expiry", async () => {
  const clock = manualClock();
  const native = fakeNative();
  let compacting = false;
  const f = await host({
    clock: clock.clock,
    keepAliveMs: 60,
    connect: async (...args) => {
      const adapter = await native.connect(...args);
      if (native.state.resumes.length > 1) return adapter;
      return {
        ...adapter,
        get compacting() {
          return compacting;
        },
        turn: async () => {
          compacting = true;
          return { status: "completed" };
        },
      };
    },
  });
  try {
    await f.host.execute(open);
    const completed = nextEvent(f, (event) => event.type === "turn.completed");
    await f.host.execute(turn);
    await completed;
    for (const sessionId of ["a", "b", "c", "d", "e"]) {
      clock.advance(1);
      await f.host.execute({ ...open, sessionId });
    }
    const reaped = nextEvent(f, (event) => event.type === "session.closed");
    clock.advance(10);
    await reaped;
    await flushMicrotasks();
    expect(closedEvents(f.events)).toEqual([["a", "idle"]]);
    clock.advance(60);
    await flushMicrotasks();
    expect(
      closedEvents(f.events)
        .map(([id]) => id)
        .sort((a, b) => a.localeCompare(b)),
    ).toEqual(["a", "b", "c", "d", "e"]);
    compacting = false;
    const expired = nextEvent(f, (event) => event.type === "session.closed");
    clock.advance(10);
    expect(await expired).toMatchObject({ sessionId: open.sessionId, reason: "idle" });
  } finally {
    await f.host.dispose();
  }
});

test("the reaper starts the idle timeout after compaction finishes", async () => {
  const clock = manualClock();
  const native = fakeNative();
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const f = await host({
    clock: clock.clock,
    keepAliveMs: 30,
    connect: async (...args) => ({
      ...(await native.connect(...args)),
      capabilities: { ...capabilities, compact: true },
      compact: () => {
        started.resolve();
        return finish.promise;
      },
    }),
  });
  try {
    await f.host.execute(open);
    await f.host.execute({ ...open, sessionId: "session-b" });
    const compact = f.host.execute({ ...open, type: "compact" });
    await started.promise;
    const reaped = nextEvent(f, (event) => event.type === "session.closed");
    clock.advance(60);
    await reaped;
    await flushMicrotasks();
    expect(closedEvents(f.events)).toEqual([["session-b", "idle"]]);
    finish.resolve();
    await compact;
    clock.advance(10);
    await flushMicrotasks();
    expect(closedEvents(f.events)).toHaveLength(1);
    const expired = nextEvent(f, (event) => event.type === "session.closed");
    clock.advance(20);
    expect(await expired).toMatchObject({ sessionId: "session-a", reason: "idle" });
  } finally {
    finish.resolve();
    await f.host.dispose();
  }
});

test("the reaper closes idle sessions but keeps sessions with a live turn", async () => {
  const clock = manualClock();
  const f = await host({ keepAliveMs: 30, clock: clock.clock });
  try {
    await f.host.execute(open);
    await f.host.execute({ ...open, sessionId: "session-b" });
    await f.host.execute({ ...turn, sessionId: "session-b" });
    const reaped = nextEvent(f, (event) => event.type === "session.closed");
    for (let step = 0; step < 12; step++) clock.advance(10);
    await reaped;
    await flushMicrotasks();
    const closed = f.events.filter((event) => event.type === "session.closed");
    expect(closed.map((event) => [event.sessionId, event.reason])).toEqual([["session-a", "idle"]]);
  } finally {
    await f.host.dispose();
  }
});

function closedEvents(events: HarnessEvent[]) {
  return events.flatMap<[string, string]>((event) =>
    event.type === "session.closed" ? [[event.sessionId, event.reason]] : [],
  );
}

test("interrupt without the live turn fails with no-live-turn", async () => {
  const f = await host();
  try {
    const interrupt = {
      type: "interrupt" as const,
      organizationId: "org-a",
      sessionId: "session-a",
      turnId,
    };
    await rejects(f.host.execute(interrupt), { code: "no-live-turn" });
    await f.host.execute(open);
    await rejects(f.host.execute(interrupt), { code: "no-live-turn" });
  } finally {
    await f.host.dispose();
  }
});

test("a fresh open replaces an idle session in the same epoch without resuming it", async () => {
  const f = await host();
  try {
    await f.host.execute({ ...open, nativeSessionId: "previous" });
    const ref = await f.host.execute({ ...open, fresh: true });
    expect(ref.resumed).toBe(false);
    expect(f.native.state.resumes).toEqual(["previous", undefined]);
    expect(closedEvents(f.events)).toEqual([["session-a", "closed"]]);
  } finally {
    await f.host.dispose();
  }
});

test("open with another epoch or native session replaces the open session", async () => {
  const f = await host();
  try {
    await f.host.execute({ ...open, nativeSessionId: "native-1" });
    expect(await f.host.execute({ ...open, nativeSessionId: "native-1" })).toMatchObject({
      nativeSessionId: "native-1",
    });
    expect(f.native.state.resumes).toEqual(["native-1"]);
    const fresh = await f.host.execute({ ...open, epoch: 1 });
    expect(fresh).toMatchObject({ nativeSessionId: "native-new", resumed: false });
    expect(f.native.state.resumes).toEqual(["native-1", undefined]);
    await f.host.execute({ ...open, epoch: 1, nativeSessionId: "native-2" });
    expect(f.native.state.resumes).toEqual(["native-1", undefined, "native-2"]);
    expect(closedEvents(f.events)).toEqual([
      ["session-a", "closed"],
      ["session-a", "closed"],
    ]);
  } finally {
    await f.host.dispose();
  }
});

test("connection secrets reach a local server's environment, and a remote server only through the proxy", async () => {
  const requests: McpCredentialRequest[] = [];
  const f = await host({
    credentials: async (request) => {
      requests.push(request);
      return {
        status: "ready",
        headers: { Authorization: "Bearer vault-token" },
        environment: { TOOLS_KEY: "vault-key" },
      };
    },
  });
  const servers = [
    {
      id: "local",
      name: "Local",
      transport: "stdio" as const,
      command: "tools",
      environment: { LOG: "1" },
      credentials: true as const,
      revision: 1,
    },
    {
      id: "remote",
      name: "Remote",
      transport: "http" as const,
      url: "https://tools.example/mcp",
      credentials: true as const,
      revision: 1,
    },
  ];
  try {
    await f.host.execute({ ...open, mcpServers: servers });
    const [local, remote] = structuredClone(f.native.state.context?.mcpServers ?? []);
    const route = structuredClone(remote);
    if (!route || route.transport !== "http") throw new Error("Expected a remote server.");
    expect(local).toEqual({
      name: "Local",
      transport: "stdio",
      command: "tools",
      args: [],
      environment: { LOG: "1", TOOLS_KEY: "vault-key" },
    });
    expect(remote).toMatchObject({
      name: "Remote",
      transport: "http",
      url: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/r\/[a-f0-9]{32}$/),
      headers: { Authorization: expect.stringMatching(/^Bearer [a-f0-9]{64}$/) },
    });
    expect(JSON.stringify(remote)).not.toContain("vault-token");
    expect(requests).toEqual([{ organizationId: "org-a", connectionId: "local", revision: 1 }]);
    await f.host.execute({ type: "close", organizationId: "org-a", sessionId: "session-a" });
    const after = await fetch(route.url, { method: "POST", headers: route.headers, body: "{}" });
    expect(after.status).toBe(404);
  } finally {
    await f.host.dispose();
  }
});

test("a connection that needs credentials is left out when the host has none", async () => {
  const f = await host();
  try {
    await f.host.execute({
      ...open,
      mcpServers: [
        {
          id: "remote",
          name: "Remote",
          transport: "http",
          url: "https://tools.example/mcp",
          credentials: true,
          revision: 1,
        },
      ],
    });
    expect(f.native.state.context?.mcpServers).toEqual([]);
    expect(f.events).toContainEqual(
      expect.objectContaining({ type: "error", code: "mcp-unavailable" }),
    );
  } finally {
    await f.host.dispose();
  }
});

test("the agent's MCP servers reach the adapter, and a change reopens and resumes the session", async () => {
  const f = await host();
  const server = {
    id: "tools",
    name: "Tools",
    transport: "http" as const,
    url: "https://tools.example/mcp",
  };
  try {
    await f.host.execute({ ...open, nativeSessionId: "native-1", mcpServers: [server] });
    expect(f.native.state.context?.mcpServers).toEqual([
      { name: "Tools", transport: "http", url: "https://tools.example/mcp", headers: {} },
    ]);
    const { url, ...rest } = server;
    await f.host.execute({ ...open, nativeSessionId: "native-1", mcpServers: [{ url, ...rest }] });
    expect(f.native.state.resumes).toEqual(["native-1"]);
    await f.host.execute({ ...open, nativeSessionId: "native-1" });
    expect(f.native.state.resumes).toEqual(["native-1", "native-1"]);
    expect(f.native.state.context?.mcpServers).toEqual([]);
    expect(closedEvents(f.events)).toEqual([["session-a", "closed"]]);
  } finally {
    await f.host.dispose();
  }
});

test("an MCP reset revokes cached credentials and reconnects only affected sessions", async () => {
  let token = "old-grant";
  const remote = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => Response.json({ authorization: request.headers.get("authorization") }),
  });
  const f = await host({
    credentials: async () => ({
      status: "ready",
      headers: { Authorization: `Bearer ${token}` },
      environment: {},
    }),
  });
  const server = {
    id: "remote",
    name: "Remote",
    transport: "http" as const,
    url: new URL("/mcp", remote.url).href,
    credentials: true as const,
    revision: 1,
  };
  const post = (route: { url: string; headers: Record<string, string> }) =>
    fetch(route.url, { method: "POST", headers: route.headers, body: "{}" });
  try {
    await f.host.execute({ ...open, mcpServers: [server] });
    const oldRoute = f.native.state.context!.mcpServers![0]!;
    if (oldRoute.transport !== "http") throw new Error("Expected HTTP route");
    expect(await (await post(oldRoute)).json()).toEqual({ authorization: "Bearer old-grant" });
    await f.host.execute({ ...open, sessionId: "unrelated" });
    await f.host.configure({ organizationId: "org-b", agents: [agent()] });
    await f.host.execute({
      ...open,
      organizationId: "org-b",
      sessionId: "other-org",
      mcpServers: [server],
    });
    const otherRoute = f.native.state.context!.mcpServers![0]!;
    if (otherRoute.transport !== "http") throw new Error("Expected HTTP route");
    token = "new-grant";
    await f.host.resetMcpConnection({ organizationId: "org-a", connectionId: server.id });
    expect((await post(oldRoute)).status).toBe(404);
    expect((await post(otherRoute)).status).toBe(200);
    expect(closedEvents(f.events)).toEqual([["session-a", "configuration"]]);
    await f.host.execute({ ...open, nativeSessionId: "native-new", mcpServers: [server] });
    const newRoute = f.native.state.context!.mcpServers![0]!;
    if (newRoute.transport !== "http") throw new Error("Expected HTTP route");
    expect(await (await post(newRoute)).json()).toEqual({ authorization: "Bearer new-grant" });
    expect(f.native.state.resumes.at(-1)).toBe("native-new");
  } finally {
    await f.host.dispose();
    await remote.stop(true);
  }
});

test("an MCP reset revokes remote access during a turn without interrupting its work", async () => {
  const f = await host({
    credentials: async () => ({ status: "ready", headers: {}, environment: {} }),
  });
  try {
    await f.host.execute({
      ...open,
      mcpServers: [
        {
          id: "remote",
          name: "Remote",
          transport: "http",
          url: "https://tools.example/mcp",
          credentials: true,
          revision: 1,
        },
      ],
    });
    const route = f.native.state.context!.mcpServers![0]!;
    if (route.transport !== "http") throw new Error("Expected HTTP route");
    await f.host.execute(turn);
    await f.host.resetMcpConnection({ organizationId: "org-a", connectionId: "remote" });
    expect(
      (await fetch(route.url, { method: "POST", headers: route.headers, body: "{}" })).status,
    ).toBe(404);
    expect(closedEvents(f.events)).toEqual([]);
    expect(f.events.some((event) => event.type === "turn.completed")).toBe(false);
    expect(f.native.state.context!.lease!.endpoint!.touch()).toBe(true);
    const closed = nextEvent(f, (event) => event.type === "session.closed");
    f.native.state.finish?.({ status: "completed" });
    await closed;
    expect(closedEvents(f.events)).toEqual([["session-a", "configuration"]]);
    expect(f.events).toContainEqual(
      expect.objectContaining({
        type: "turn.completed",
        result: { status: "completed" },
      }),
    );
  } finally {
    await f.host.dispose();
  }
});

test("an agent-scoped MCP reset leaves other agents using the same connection alone", async () => {
  const f = await host();
  const server = {
    id: "remote",
    name: "Remote",
    transport: "http" as const,
    url: "https://tools.example/mcp",
  };
  try {
    await f.host.configure({
      organizationId: "org-a",
      agents: [agent(), agent({ id: "other-agent" })],
    });
    await f.host.execute({ ...open, mcpServers: [server] });
    await f.host.execute({
      ...open,
      sessionId: "other-session",
      agentId: "other-agent",
      mcpServers: [server],
    });
    await f.host.resetMcpConnection({
      organizationId: "org-a",
      connectionId: server.id,
      agentId,
    });
    expect(closedEvents(f.events)).toEqual([["session-a", "configuration"]]);
    await f.host.execute({ ...turn, sessionId: "other-session" });
    expect(f.events.at(-1)).toMatchObject({ type: "turn.started", sessionId: "other-session" });
  } finally {
    await f.host.dispose();
  }
});

test("an MCP reset cancels a pending connection before its late adapter can be reused", async () => {
  const native = fakeNative();
  const connecting = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const f = await host({
    connect: async (...args) => {
      connecting.resolve();
      await release.promise;
      return native.connect(...args);
    },
  });
  try {
    const opened = f.host
      .execute({
        ...open,
        mcpServers: [
          {
            id: "remote",
            name: "Remote",
            transport: "http",
            url: "https://tools.example/mcp",
          },
        ],
      })
      .catch((error: Error) => error);
    await connecting.promise;
    const reset = f.host.resetMcpConnection({ organizationId: "org-a", connectionId: "remote" });
    release.resolve();
    expect(await opened).toMatchObject({ code: "not-connected" });
    await reset;
    await rejects(f.host.execute(turn), { code: "not-connected" });
  } finally {
    release.resolve();
    await f.host.dispose();
  }
});

test("configure closes changed idle sessions at once and live ones after their turn", async () => {
  const f = await host();
  try {
    await f.host.execute(open);
    await f.host.execute({ ...open, sessionId: "session-b" });
    await f.host.execute({ ...turn, sessionId: "session-b" });
    await f.host.configure({
      organizationId: "org-a",
      agents: [agent({ instructions: "Changed" })],
    });
    expect(closedEvents(f.events)).toEqual([["session-a", "configuration"]]);
    expect(f.events.some((event) => event.type === "turn.completed")).toBe(false);
    const closedB = nextEvent(
      f,
      (event) => event.type === "session.closed" && event.sessionId === "session-b",
    );
    f.native.state.finish!({ status: "completed", consumedInputIds: ["item-1"] });
    await closedB;
    expect(closedEvents(f.events)).toEqual([
      ["session-a", "configuration"],
      ["session-b", "configuration"],
    ]);
    const completed = f.events.findIndex((event) => event.type === "turn.completed");
    expect(f.events[completed]).toMatchObject({ result: { status: "completed" } });
    expect(completed).toBeLessThan(f.events.length - 1);
  } finally {
    await f.host.dispose();
  }
});

test("configure retires all changed sessions when one disconnect fails", async () => {
  const native = fakeNative();
  let first = true;
  const f = await host({
    connect: async (...args) => {
      const adapter = await native.connect(...args);
      if (!first) return adapter;
      first = false;
      return {
        ...adapter,
        disconnect: async () => {
          throw new Error("disconnect failed");
        },
      };
    },
  });
  try {
    await f.host.execute(open);
    await f.host.execute({ ...open, sessionId: "session-b" });
    await rejects(
      f.host.configure({ organizationId: "org-a", agents: [agent({ instructions: "Changed" })] }),
      /disconnect failed/,
    );
    const closed = closedEvents(f.events);
    expect(closed).toContainEqual(["session-a", "configuration"]);
    expect(closed).toContainEqual(["session-b", "configuration"]);
    await rejects(f.host.execute({ ...turn, sessionId: "session-b" }), { code: "not-connected" });
  } finally {
    await f.host.dispose();
  }
});

test("a configuration the host rejects leaves the open sessions running", async () => {
  const f = await host();
  try {
    await f.host.execute(open);
    const changed = agent({ instructions: "Changed" });
    await rejects(f.host.configure({ organizationId: "org-a", agents: [changed, changed] }), {
      code: "duplicate-id",
    });
    expect(closedEvents(f.events)).toEqual([]);
    await f.host.execute(turn);
    expect(f.events.at(-1)).toMatchObject({ type: "turn.started", sessionId: "session-a" });
  } finally {
    await f.host.dispose();
  }
});

async function gatedHost(clock?: HostClock) {
  const native = fakeNative();
  const connecting = Promise.withResolvers<AdapterContext>();
  const release = Promise.withResolvers<void>();
  let disconnected = false;
  const f = await host({
    clock,
    connect: async (...args) => {
      connecting.resolve(args[1]);
      await release.promise;
      const adapter = await native.connect(...args);
      return {
        ...adapter,
        disconnect: async () => {
          disconnected = true;
        },
      };
    },
  });
  return { f, connecting, release, disconnected: () => disconnected };
}

test("a session that was opening when its agent was disabled closes instead of opening", async () => {
  const { f, connecting, release, disconnected } = await gatedHost();
  try {
    const opened = f.host.execute(open).catch((error: Error) => error);
    await connecting.promise;
    await f.host.configure({ organizationId: "org-a", agents: [agent({ enabled: false })] });
    release.resolve();
    expect(await opened).toMatchObject({ code: "not-connected" });
    expect(disconnected()).toBe(true);
    expect(closedEvents(f.events)).toEqual([["session-a", "configuration"]]);
    await rejects(f.host.execute(turn), { code: "not-connected" });
  } finally {
    release.resolve();
    await f.host.dispose();
  }
});

test("opens that wait on one pending open never open the same session twice", async () => {
  const native = fakeNative();
  const connecting = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const adapters: { disconnected: boolean }[] = [];
  const f = await host({
    connect: async (...args) => {
      const first = !adapters.length;
      const record = { disconnected: false };
      adapters.push(record);
      if (first) {
        connecting.resolve();
        await release.promise;
      }
      const adapter: NativeAdapter = {
        ...(await native.connect(...args)),
        disconnect: async () => {
          record.disconnected = true;
        },
      };
      return first ? { ...adapter, closed: Promise.resolve() } : adapter;
    },
  });
  try {
    const first = f.host.execute(open);
    await connecting.promise;
    const waiting = [f.host.execute(open), f.host.execute(open)];
    release.resolve();
    await first;
    await Promise.all(waiting);
    await f.host.dispose();
    expect(adapters).toHaveLength(2);
    expect(adapters.every((record) => record.disconnected)).toBe(true);
  } finally {
    release.resolve();
    await f.host.dispose();
  }
});

test("closeOrganization ends and closes that organization's sessions, whatever is active", async () => {
  const f = await host();
  try {
    await f.host.configure({ organizationId: "org-b", agents: [agent()] });
    await f.host.execute(open);
    await f.host.execute(turn);
    await f.host.execute({ ...open, organizationId: "org-b", sessionId: "session-b" });
    await f.host.closeOrganization("org-a");
    const ends = f.events.flatMap((event) =>
      event.type === "turn.completed" || event.type === "session.closed"
        ? [[event.type, event.sessionId]]
        : [],
    );
    expect(ends).toEqual([
      ["turn.completed", "session-a"],
      ["session.closed", "session-a"],
    ]);
    await rejects(f.host.execute(turn), { code: "not-connected" });
    expect(
      await f.host.execute({ ...open, organizationId: "org-b", sessionId: "session-b" }),
    ).toMatchObject({ id: "session-b" });
  } finally {
    await f.host.dispose();
  }
});

test("an interrupt the harness never confirms still ends the turn as interrupted", async () => {
  const clock = manualClock();
  const f = await host({ interruptGraceMs: 20, clock: clock.clock });
  try {
    await f.host.execute(open);
    await f.host.execute(turn);
    const closed = nextEvent(f, (event) => event.type === "session.closed");
    expect(
      await f.host.execute({
        type: "interrupt",
        organizationId: "org-a",
        sessionId: "session-a",
        turnId,
      }),
    ).toEqual({});
    clock.advance(19);
    await flushMicrotasks();
    expect(f.events.some((event) => event.type === "turn.completed")).toBe(false);
    clock.advance(1);
    await closed;
    const terminal = f.events.filter((event) => event.type === "turn.completed");
    expect(terminal).toHaveLength(1);
    expect(terminal[0]).toMatchObject({ turnId, result: { status: "interrupted" } });
    expect(closedEvents(f.events)).toEqual([["session-a", "closed"]]);
  } finally {
    await f.host.dispose();
  }
});

test("reopen waits for disconnect and repeated closes share terminal cleanup", async () => {
  const native = fakeNative();
  const disconnecting = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let disconnects = 0;
  const f = await host({
    connect: async (...args) => {
      const adapter = await native.connect(...args);
      return {
        ...adapter,
        disconnect: async () => {
          disconnects++;
          disconnecting.resolve();
          await release.promise;
          await adapter.disconnect();
        },
      };
    },
  });
  try {
    await f.host.execute(open);
    await f.host.execute(turn);
    const closing = f.host.execute({ ...open, type: "close" });
    await disconnecting.promise;
    const again = f.host.execute({ ...open, type: "close" });
    const reopened = f.host.execute(open);
    await flushMicrotasks();
    expect(native.state.resumes).toHaveLength(1);
    expect(f.events.filter((event) => event.type === "session.closed")).toHaveLength(0);
    release.resolve();
    await Promise.all([closing, again, reopened]);
    expect(disconnects).toBe(1);
    expect(native.state.resumes).toHaveLength(2);
    expect(f.events.map((event) => event.type)).toEqual([
      "turn.started",
      "turn.completed",
      "session.closed",
    ]);
  } finally {
    release.resolve();
    await f.host.dispose();
  }
});

test("close cancels a pending open and revokes its MCP lease", async () => {
  const { f, connecting, release, disconnected } = await gatedHost();
  try {
    const opened = f.host.execute(open);
    const outcome = opened.catch((error: Error) => error);
    const adapterContext = await connecting.promise;
    const lease = await runLifecycle(adapterContext.lease!.http());
    const closing = f.host.execute({ ...open, type: "close" });
    const response = await fetch(lease.url, {
      method: "POST",
      headers: { Authorization: `Bearer ${lease.token}` },
      body: "{}",
    });
    release.resolve();
    expect(response.status).toBe(401);
    expect(await outcome).toMatchObject({ code: "not-connected" });
    await closing;
    expect(disconnected()).toBe(true);
    expect(closedEvents(f.events)).toEqual([["session-a", "closed"]]);
  } finally {
    release.resolve();
    await f.host.dispose();
  }
});

test("concurrent disposals wait for pending opens and their native cleanup", async () => {
  const { f, connecting, release, disconnected } = await gatedHost();
  const opened = f.host.execute(open);
  const outcome = opened.catch((error: Error) => error);
  await connecting.promise;
  let disposed = 0;
  const first = f.host.dispose().then(() => {
    disposed++;
  });
  const second = f.host.dispose().then(() => {
    disposed++;
  });
  await flushMicrotasks();
  const beforeRelease = disposed;
  release.resolve();
  await Promise.all([first, second]);
  expect(await outcome).toMatchObject({ code: "disposed" });
  expect(beforeRelease).toBe(0);
  expect(disconnected()).toBe(true);
  expect(disposed).toBe(2);
  expect(closedEvents(f.events)).toEqual([["session-a", "closed"]]);
});

test("disposal reports every session cleanup failure, not only the first", async () => {
  const native = fakeNative();
  let failed = 0;
  const f = await host({
    connect: async (...args) => {
      const adapter = await native.connect(...args);
      return {
        ...adapter,
        disconnect: async () => {
          throw new Error(`disconnect failed ${++failed}`);
        },
      };
    },
  });
  try {
    await f.host.execute(open);
    await f.host.execute({ ...open, sessionId: "session-b" });
    let failure: unknown;
    try {
      await f.host.dispose();
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(AggregateError);
    if (failure instanceof AggregateError)
      expect(
        failure.errors.map((error) => (error instanceof Error ? error.message : String(error))),
      ).toEqual(["disconnect failed 1", "disconnect failed 2"].toSorted());
  } finally {
    await f.host.dispose().catch(() => {});
  }
});

test("a failed disconnect still ends its turn, revokes MCP and allows a fresh open", async () => {
  const native = fakeNative();
  let fail = true;
  const f = await host({
    connect: async (...args) => {
      const adapter = await native.connect(...args);
      return {
        ...adapter,
        disconnect: async () => {
          if (fail) throw new Error("disconnect failed");
          await adapter.disconnect();
        },
      };
    },
  });
  try {
    await f.host.execute(open);
    await f.host.execute(turn);
    const lease = await runLifecycle(native.state.context!.lease!.http());
    await rejects(f.host.execute({ ...open, type: "close" }), /disconnect failed/);
    expect(f.events.map((event) => event.type)).toEqual([
      "turn.started",
      "turn.completed",
      "session.closed",
    ]);
    expect(f.events[1]).toMatchObject({ turnId, result: { status: "failed" } });
    const response = await fetch(lease.url, {
      method: "POST",
      headers: { Authorization: `Bearer ${lease.token}` },
      body: "{}",
    });
    expect(response.status).toBe(401);
    fail = false;
    await f.host.execute(open);
    await f.host.execute(turn);
    const completed = nextEvent(f, (event) => event.type === "turn.completed");
    native.state.finish!({ status: "completed" });
    await completed;
    expect(f.events.filter((event) => event.type === "turn.completed")).toHaveLength(2);
  } finally {
    fail = false;
    await f.host.dispose();
  }
});

test("a native exit ends the live turn and closes the session with native_exited", async () => {
  const native = fakeNative();
  const exited = Promise.withResolvers<void>();
  const f = await host({
    connect: async (...args) => ({ ...(await native.connect(...args)), closed: exited.promise }),
  });
  try {
    await f.host.execute(open);
    await f.host.execute(turn);
    const closed = nextEvent(f, (event) => event.type === "session.closed");
    exited.resolve();
    await closed;
    expect(f.events.map((event) => event.type)).toEqual([
      "turn.started",
      "turn.completed",
      "session.closed",
    ]);
    expect(f.events[1]).toMatchObject({ turnId, result: { status: "failed" } });
    expect(closedEvents(f.events)).toEqual([["session-a", "native_exited"]]);
    await rejects(f.host.execute(turn), { code: "not-connected" });
  } finally {
    await f.host.dispose();
  }
});

test("a native exit after the host closed the session keeps the host's reason", async () => {
  const native = fakeNative();
  const exited = Promise.withResolvers<void>();
  const f = await host({
    connect: async (...args) => {
      const adapter = await native.connect(...args);
      return {
        ...adapter,
        closed: exited.promise,
        disconnect: async () => {
          exited.resolve();
          await adapter.disconnect();
        },
      };
    },
  });
  try {
    await f.host.execute(open);
    await f.host.execute({ ...open, type: "close" });
    await flushMicrotasks();
    expect(closedEvents(f.events)).toEqual([["session-a", "closed"]]);
  } finally {
    await f.host.dispose();
  }
});

test("closeOrganization cancels its pending opens without closing another organization", async () => {
  const native = fakeNative();
  const connecting = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const f = await host({
    connect: async (...args) => {
      if (args[1].directory.includes("org-a")) {
        connecting.resolve();
        await release.promise;
      }
      return native.connect(...args);
    },
  });
  try {
    await f.host.configure({ organizationId: "org-b", agents: [agent()] });
    await f.host.execute({ ...open, organizationId: "org-b", sessionId: "session-b" });
    const outcome = f.host.execute(open).catch((error: Error) => error);
    await connecting.promise;
    const closing = f.host.closeOrganization("org-a");
    release.resolve();
    expect(await outcome).toMatchObject({ code: "not-connected" });
    await closing;
    expect(closedEvents(f.events)).toEqual([["session-a", "closed"]]);
    await f.host.execute({ ...turn, organizationId: "org-b", sessionId: "session-b" });
    expect(f.events.at(-1)).toMatchObject({
      type: "turn.started",
      organizationId: "org-b",
      sessionId: "session-b",
      turnId,
      generation: 1,
    });
  } finally {
    release.resolve();
    await f.host.dispose();
  }
});

for (const action of ["close", "organization", "dispose"] as const) {
  test(`${action} reports a disconnect failure after cancelling a pending open`, async () => {
    const native = fakeNative();
    const connecting = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const f = await host({
      connect: async (...args) => {
        connecting.resolve();
        await release.promise;
        const adapter = await native.connect(...args);
        return {
          ...adapter,
          disconnect: async () => {
            throw new Error("pending disconnect failed");
          },
        };
      },
    });
    try {
      const opened = f.host.execute(open).catch((error: Error) => error);
      await connecting.promise;
      let closing: Promise<void>;
      if (action === "close") closing = f.host.execute({ ...open, type: "close" });
      else if (action === "organization") closing = f.host.closeOrganization("org-a");
      else closing = f.host.dispose();
      const closed = closing.catch((error: Error) => error);
      release.resolve();
      expect(await closed).toMatchObject({ message: "pending disconnect failed" });
      expect(await opened).toMatchObject({ message: "pending disconnect failed" });
      expect(closedEvents(f.events)).toEqual([["session-a", "closed"]]);
    } finally {
      release.resolve();
      await f.host.dispose().catch(() => {});
    }
  });
}

function manualClock() {
  let now = 0;
  const timers = new Map<() => void, number>();
  const clock: HostClock = {
    now: () => now,
    later(callback, milliseconds) {
      timers.set(callback, now + milliseconds);
      return () => {
        timers.delete(callback);
      };
    },
  };
  return {
    clock,
    pending: () => timers.size,
    advance(milliseconds: number) {
      now += milliseconds;
      for (const [callback, due] of timers) {
        if (due > now) continue;
        timers.delete(callback);
        callback();
      }
    },
  };
}

for (const action of ["close", "organization", "dispose"] as const) {
  test(`${action} bounds a stuck disconnect and ignores its late completion`, async () => {
    const native = fakeNative();
    const clock = manualClock();
    const disconnecting = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let disconnects = 0;
    const f = await host({
      clock: clock.clock,
      connect: async (...args) => {
        const adapter = await native.connect(...args);
        return {
          ...adapter,
          disconnect: async () => {
            disconnects++;
            disconnecting.resolve();
            await release.promise;
            await adapter.disconnect();
          },
        };
      },
    });
    try {
      await f.host.execute(open);
      await f.host.execute(turn);
      const lease = await runLifecycle(native.state.context!.lease!.http());
      let closing: Promise<void>;
      if (action === "close") closing = f.host.execute({ ...open, type: "close" });
      else if (action === "organization") closing = f.host.closeOrganization("org-a");
      else closing = f.host.dispose();
      let finished = false;
      const outcome = closing
        .catch((error: Error) => error)
        .then((result) => {
          finished = true;
          return result;
        });
      await disconnecting.promise;
      clock.advance(runtimeLimits.host.disconnectTimeoutMs - 1);
      await flushMicrotasks();
      expect(finished).toBe(false);
      clock.advance(1);
      expect(await outcome).toMatchObject({ code: "request-timeout" });
      expect(f.events.map((event) => event.type)).toEqual([
        "turn.started",
        "turn.completed",
        "session.closed",
      ]);
      expect(f.events[1]).toMatchObject({ turnId, result: { status: "failed" } });
      if (action !== "dispose") {
        const response = await fetch(lease.url, {
          method: "POST",
          headers: { Authorization: `Bearer ${lease.token}` },
          body: "{}",
        });
        expect(response.status).toBe(401);
        await f.host.execute(open);
      }
      release.resolve();
      await flushMicrotasks();
      expect(disconnects).toBe(1);
      expect(f.events.filter((event) => event.type === "turn.completed")).toHaveLength(1);
      expect(closedEvents(f.events)).toEqual([["session-a", "closed"]]);
      if (action !== "dispose") {
        await f.host.execute(turn);
        const completed = nextEvent(f, (event) => event.type === "turn.completed");
        native.state.finish!({ status: "completed" });
        await completed;
        expect(f.events.at(-1)).toMatchObject({
          type: "turn.completed",
          result: { status: "completed" },
        });
      }
    } finally {
      release.resolve();
      await f.host.dispose().catch(() => {});
    }
    expect(clock.pending()).toBe(0);
  });
}

test("a turn that completes during interrupt grace cancels escalation", async () => {
  const clock = manualClock();
  const f = await host({ interruptGraceMs: 20, clock: clock.clock });
  try {
    await f.host.execute(open);
    await f.host.execute(turn);
    await f.host.execute({ ...turn, type: "interrupt" });
    const completed = nextEvent(f, (event) => event.type === "turn.completed");
    f.native.state.finish!({ status: "completed" });
    await completed;
    expect(clock.pending()).toBe(1); // Only the idle-session reaper remains.
    clock.advance(20);
    await flushMicrotasks();
    expect(f.events.filter((event) => event.type === "turn.completed")).toHaveLength(1);
    expect(closedEvents(f.events)).toEqual([]);
    await f.host.execute({
      ...turn,
      turnId: "next-turn",
      context: { ...context, turnId: "next-turn" },
    });
    expect(f.events.at(-1)).toMatchObject({ type: "turn.started", turnId: "next-turn" });
  } finally {
    await f.host.dispose();
  }
  expect(clock.pending()).toBe(0);
});

test("an interrupt command finishes when grace expires even if its native receipt hangs", async () => {
  const clock = manualClock();
  const native = fakeNative();
  const receipt = Promise.withResolvers<Awaited<ReturnType<NativeAdapter["interrupt"]>>>();
  const f = await host({
    interruptGraceMs: 20,
    clock: clock.clock,
    connect: async (...args) => ({
      ...(await native.connect(...args)),
      interrupt: () => receipt.promise,
    }),
  });
  try {
    await f.host.execute(open);
    await f.host.execute(turn);
    let finished = false;
    const interrupted = f.host.execute({ ...turn, type: "interrupt" }).then((result) => {
      finished = true;
      return result;
    });
    clock.advance(19);
    await flushMicrotasks();
    expect(finished).toBe(false);
    clock.advance(1);
    await flushMicrotasks();
    expect(finished).toBe(true);
    expect(await interrupted).toEqual({});
    expect(f.events.filter((event) => event.type === "turn.completed")).toHaveLength(1);
    expect(f.events.find((event) => event.type === "turn.completed")).toMatchObject({
      result: { status: "interrupted" },
    });
    receipt.reject(new Error("late receipt failure"));
    await flushMicrotasks();
    expect(closedEvents(f.events)).toEqual([["session-a", "closed"]]);
  } finally {
    receipt.resolve({});
    await f.host.dispose();
  }
  expect(clock.pending()).toBe(0);
});

test("disconnect allows native cleanup to finish beyond the short interrupt wait", async () => {
  const clock = manualClock();
  const native = fakeNative();
  const disconnecting = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const f = await host({
    clock: clock.clock,
    connect: async (...args) => ({
      ...(await native.connect(...args)),
      disconnect: async () => {
        disconnecting.resolve();
        await release.promise;
      },
    }),
  });
  try {
    await f.host.execute(open);
    let finished = false;
    const closed = f.host.execute({ ...open, type: "close" }).then(() => {
      finished = true;
    });
    await disconnecting.promise;
    clock.advance(runtimeLimits.acp.closeTimeoutMs + 1);
    await flushMicrotasks();
    expect(finished).toBe(false);
    release.resolve();
    await closed;
    expect(closedEvents(f.events)).toEqual([["session-a", "closed"]]);
    expect(clock.pending()).toBe(1);
  } finally {
    release.resolve();
    await f.host.dispose();
  }
  expect(clock.pending()).toBe(0);
});

for (const failure of ["throw", "hang"] as const) {
  test(`organization shutdown disconnects even when interrupt ${failure === "throw" ? "throws" : "hangs"}`, async () => {
    const clock = manualClock();
    const native = fakeNative();
    const receipt = Promise.withResolvers<Awaited<ReturnType<NativeAdapter["interrupt"]>>>();
    const interrupting = Promise.withResolvers<void>();
    const f = await host({
      clock: clock.clock,
      connect: async (...args) => ({
        ...(await native.connect(...args)),
        interrupt: () => {
          interrupting.resolve();
          if (failure === "throw") throw new Error("interrupt failed");
          return receipt.promise;
        },
      }),
    });
    try {
      await f.host.execute(open);
      await f.host.execute(turn);
      const closed = f.host.closeOrganization("org-a");
      await interrupting.promise;
      if (failure === "hang") {
        clock.advance(runtimeLimits.host.nativeCloseWaitMs - 1);
        await flushMicrotasks();
        expect(closedEvents(f.events)).toEqual([]);
        clock.advance(1);
      }
      await closed;
      expect(f.events.map((event) => event.type)).toEqual([
        "turn.started",
        "turn.completed",
        "session.closed",
      ]);
      await rejects(f.host.execute(turn), { code: "not-connected" });
    } finally {
      receipt.resolve({});
      await f.host.dispose();
    }
    expect(clock.pending()).toBe(0);
  });
}

test("late native completion cannot end a turn twice after interrupt escalation", async () => {
  const clock = manualClock();
  const native = fakeNative();
  const f = await host({
    interruptGraceMs: 20,
    clock: clock.clock,
    connect: async (...args) => ({
      ...(await native.connect(...args)),
      disconnect: async () => {},
    }),
  });
  try {
    await f.host.execute(open);
    await f.host.execute(turn);
    const finish = native.state.finish!;
    await f.host.execute({ ...turn, type: "interrupt" });
    const closed = nextEvent(f, (event) => event.type === "session.closed");
    clock.advance(20);
    await closed;
    finish({ status: "completed" });
    await flushMicrotasks();
    const completed = f.events.filter((event) => event.type === "turn.completed");
    expect(completed).toHaveLength(1);
    expect(completed[0]).toMatchObject({ turnId, result: { status: "interrupted" } });
    expect(closedEvents(f.events)).toEqual([["session-a", "closed"]]);
  } finally {
    await f.host.dispose();
  }
  expect(clock.pending()).toBe(0);
});

for (const action of ["close", "organization", "dispose"] as const) {
  test(`${action} bounds a stuck pending open and cleans up its late adapter`, async () => {
    const clock = manualClock();
    const { f, connecting, release, disconnected } = await gatedHost(clock.clock);
    try {
      const opened = f.host.execute(open).catch((error: Error) => error);
      const adapterContext = await connecting.promise;
      const lease = await runLifecycle(adapterContext.lease!.http());
      let closing: Promise<void>;
      if (action === "close") closing = f.host.execute({ ...open, type: "close" });
      else if (action === "organization") closing = f.host.closeOrganization("org-a");
      else closing = f.host.dispose();
      let finished = false;
      const outcome = closing
        .catch((error: Error) => error)
        .then((result) => {
          finished = true;
          return result;
        });
      clock.advance(1_999);
      await flushMicrotasks();
      expect(finished).toBe(false);
      clock.advance(1);
      expect(await outcome).toMatchObject({ code: "request-timeout" });
      expect(disconnected()).toBe(false);
      if (action !== "dispose") {
        const response = await fetch(lease.url, {
          method: "POST",
          headers: { Authorization: `Bearer ${lease.token}` },
          body: "{}",
        });
        expect(response.status).toBe(401);
      }
      release.resolve();
      expect(await opened).toMatchObject({
        code: action === "dispose" ? "disposed" : "not-connected",
      });
      expect(disconnected()).toBe(true);
      await rejects(f.host.execute(turn), {
        code: action === "dispose" ? "disposed" : "not-connected",
      });
    } finally {
      release.resolve();
      const cleanup = f.host.dispose().catch(() => {});
      clock.advance(2_000);
      await cleanup;
    }
  });
}

for (const action of ["close", "organization", "dispose"] as const) {
  for (const failure of [false, true]) {
    test(`${action} handles overlapping pending-open cleanup with ${failure ? "disconnect failure" : "timeout"}`, async () => {
      const native = fakeNative();
      const clock = manualClock();
      const connecting = Promise.withResolvers<void>();
      const releaseConnect = Promise.withResolvers<void>();
      const disconnecting = Promise.withResolvers<void>();
      const releaseDisconnect = Promise.withResolvers<void>();
      const f = await host({
        clock: clock.clock,
        connect: async (...args) => {
          connecting.resolve();
          await releaseConnect.promise;
          const adapter = await native.connect(...args);
          return {
            ...adapter,
            disconnect: async () => {
              disconnecting.resolve();
              await releaseDisconnect.promise;
            },
          };
        },
      });
      try {
        const opened = f.host.execute(open).catch((error: Error) => error);
        await connecting.promise;
        const firstClose = f.host
          .execute({ ...open, type: "close" })
          .catch((error: Error) => error);
        releaseConnect.resolve();
        await disconnecting.promise;
        let closing: Promise<void>;
        if (action === "close") closing = f.host.execute({ ...open, type: "close" });
        else if (action === "organization") closing = f.host.closeOrganization("org-a");
        else closing = f.host.dispose();
        const outcome = closing.catch((error: Error) => error);
        if (failure) releaseDisconnect.reject(new Error("overlap disconnect failed"));
        else clock.advance(2_000);
        const expected = failure
          ? { message: "overlap disconnect failed" }
          : { code: "request-timeout" };
        expect(await outcome).toMatchObject(expected);
        expect(await firstClose).toMatchObject(expected);
        releaseDisconnect.resolve();
        const openError = { code: action === "dispose" ? "disposed" : "not-connected" };
        expect(await opened).toMatchObject(failure ? expected : openError);
        await rejects(f.host.execute(turn), {
          code: action === "dispose" ? "disposed" : "not-connected",
        });
      } finally {
        releaseConnect.resolve();
        releaseDisconnect.resolve();
        const cleanup = f.host.dispose().catch(() => {});
        clock.advance(2_000);
        await cleanup;
      }
    });
  }
}
