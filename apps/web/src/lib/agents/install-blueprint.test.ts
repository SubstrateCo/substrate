import {
  marketplaceExaUrl,
  marketplaceSkill,
  marketplaceTemplate,
} from "@substrate/contracts/agents/marketplace";
import type { McpConnectionView } from "@substrate/contracts/harness-runtime";
import type { ManagedConnection } from "@substrate/contracts/mcp-connections";

import { desktopBlueprintCandidate, managedBlueprintCandidate } from "./blueprint-connections";
import { setUpBlueprint, type BlueprintLocalConfiguration } from "./install-blueprint";
import type { McpConnectionSave } from "@/lib/desktop/agents/mcp-connections";
import { expect, test } from "bun:test";

const agentId = "0b0e3f0a-8f0f-4c59-9d0f-2f5f5c9f7a11";
const chief = marketplaceTemplate("chief-bot")!;
const analyst = marketplaceTemplate("research-analyst")!;

async function failureMessage(work: Promise<unknown>) {
  return work.then(
    () => "",
    (error: Error) => error.message,
  );
}

function desktop(options: { onDisk?: string[]; resetFailures?: number; exa?: string[] } = {}) {
  let resetFailures = options.resetFailures ?? 0;
  const saved: { source: string; name: string }[] = [];
  const connections: McpConnectionSave[] = [];
  const given: string[] = [];
  const local: BlueprintLocalConfiguration = {
    async resetDefaults() {
      if (resetFailures-- > 0) throw new Error("Harness unavailable.");
    },
    scan: async () => ({
      skills: (options.onDisk ?? []).map((id) => ({
        id,
        name: id,
        description: "",
        content: "Edited by the owner.",
      })),
      mcpServers: [],
      workspace: null,
    }),
    async installSkill(input) {
      saved.push(input);
    },
  };
  const mcp = {
    test: async () => ({
      status: "connected" as const,
      tools: [{ name: "web_search_exa" }, { name: "crawling_exa" }],
    }),
    list: async (): Promise<McpConnectionView[]> =>
      options.exa
        ? [
            {
              connection: {
                id: "exa",
                name: "Exa",
                transport: "http",
                url: marketplaceExaUrl,
                headers: {},
                secretHeaders: [],
                auth: { type: "none" },
              },
              storedSecrets: [],
              signIn: "not-required",
              agentIds: options.exa,
              icon: null,
              updatedAt: 0,
            },
          ]
        : [],
    async save(input: McpConnectionSave) {
      connections.push(input);
      return { id: "exa" };
    },
    async setAgent(input: { agentId: string; connectionId: string }) {
      given.push(`${input.connectionId}/${input.agentId}`);
    },
  };
  return { local, mcp, saved, connections, given };
}

test("installs every declared skill through the package installer, not custom skill saves", async () => {
  const { local, mcp, saved, connections } = desktop();
  await setUpBlueprint(chief, agentId, local, mcp);
  expect(saved).toEqual(chief.skills.map(marketplaceSkill));
  expect(connections).toEqual([]);
});

test("a retry keeps a skill that is already on disk", async () => {
  const { local, mcp, saved } = desktop({ onDisk: ["owner-brief"] });
  await setUpBlueprint(chief, agentId, local, mcp);
  expect(saved.map((skill) => skill.name)).toEqual(
    chief.skills
      .map(marketplaceSkill)
      .map((skill) => skill.name)
      .filter((id) => id !== "owner-brief"),
  );
});

test("a blueprint checks installed skill IDs in one pass and installs missing skills in order", async () => {
  const onDisk = [...Array.from({ length: 30 }, (_, i) => `custom-${i}`), "owner-brief"];
  const { local, mcp, saved } = desktop({ onDisk });
  const scanned = await local.scan();
  let reads = 0;
  for (const skill of scanned.skills) {
    const id = skill.id;
    Object.defineProperty(skill, "id", {
      get() {
        reads++;
        return id;
      },
    });
  }
  local.scan = async () => scanned;
  await setUpBlueprint(chief, agentId, local, mcp);
  expect(saved).toEqual(chief.skills.slice(1).map(marketplaceSkill));
  expect(reads).toBeLessThanOrEqual(onDisk.length);
});

test("a blueprint can combine Substrate and external GitHub skills", async () => {
  const { local, mcp, saved } = desktop();
  await setUpBlueprint(
    {
      ...chief,
      skills: [chief.skills[0]!, "vercel-labs/agent-skills@web-design-guidelines"],
    },
    agentId,
    local,
    mcp,
  );
  expect(saved).toEqual([
    { source: "SubstrateCo/substrate", name: "owner-brief" },
    { source: "vercel-labs/agent-skills", name: "web-design-guidelines" },
  ]);
});

test("retrying a partial package install keeps completed skills and installs the rest", async () => {
  const state = desktop();
  const onDisk: string[] = [];
  const scan = state.local.scan;
  state.local.scan = async () => ({
    ...(await scan()),
    skills: onDisk.map((id) => ({ id, name: id, description: "", content: "Installed" })),
  });
  let fail = true;
  state.local.installSkill = async (input) => {
    if (fail && input.name === "decision-queue") throw new Error("Offline.");
    state.saved.push(input);
    onDisk.push(input.name);
  };
  expect(await failureMessage(setUpBlueprint(chief, agentId, state.local, state.mcp))).toBe(
    "Offline.",
  );
  expect(onDisk).toEqual(["owner-brief"]);
  fail = false;
  await setUpBlueprint(chief, agentId, state.local, state.mcp);
  expect(state.saved).toEqual(chief.skills.map(marketplaceSkill));
});

test("invalid skill declarations fail before writing agent files or assigning connections", async () => {
  const state = desktop();
  let reset = false;
  state.local.resetDefaults = async () => {
    reset = true;
  };
  const error = await failureMessage(
    setUpBlueprint(
      { ...analyst, skills: ["../outside@owner-brief"] },
      agentId,
      state.local,
      state.mcp,
      { selections: { "public-web": { kind: "local" } } },
    ),
  );
  expect(error).toContain("Use a public GitHub repository");
  expect(reset).toBe(false);
  expect(state.saved).toEqual([]);
  expect(state.connections).toEqual([]);
  expect(state.given).toEqual([]);
});

test("waits for the desktop to learn of the new agent, then gives up", async () => {
  const late = desktop({ resetFailures: 2 });
  await setUpBlueprint(chief, agentId, late.local, late.mcp, undefined, async () => {});
  expect(late.saved).toHaveLength(4);
  const never = desktop({ resetFailures: 5 });
  const failure = await setUpBlueprint(
    chief,
    agentId,
    never.local,
    never.mcp,
    undefined,
    async () => {},
  ).then(
    () => undefined,
    (error: Error) => error,
  );
  expect(failure?.message).toBe("Harness unavailable.");
  expect(never.saved).toEqual([]);
});

test("Research Analyst requires a submitted choice and allows explicit supplied-source-only mode", async () => {
  const first = desktop();
  expect(await failureMessage(setUpBlueprint(analyst, agentId, first.local, first.mcp))).toContain(
    "Choose a connection",
  );
  expect(first.saved).toEqual([]);
  await setUpBlueprint(analyst, agentId, first.local, first.mcp, {
    selections: { "public-web": { kind: "skip" } },
  });
  expect(first.connections).toEqual([]);
  expect(first.given).toEqual([]);
});

test("explicit local setup reuses a keyless endpoint and does not duplicate assignment", async () => {
  const copy = desktop({ exa: ["another-agent"] });
  const options = { selections: { "public-web": { kind: "local" as const } } };
  await setUpBlueprint(analyst, agentId, copy.local, copy.mcp, options);
  expect(copy.connections).toEqual([]);
  expect(copy.given).toEqual([`exa/${agentId}`]);
  const retry = desktop({ exa: [agentId] });
  await setUpBlueprint(analyst, agentId, retry.local, retry.mcp, options);
  expect(retry.given).toEqual([]);
});

test("a missing or tool-revoked desktop choice fails instead of creating a fallback", async () => {
  const state = desktop({ exa: [] });
  const options = {
    selections: { "public-web": { kind: "desktop" as const, connectionId: "missing" } },
  };
  expect(
    await failureMessage(setUpBlueprint(analyst, agentId, state.local, state.mcp, options)),
  ).toContain("Review");
  options.selections["public-web"].connectionId = "exa";
  state.mcp.test = async () => ({ status: "connected", tools: [{ name: "web_search_exa" }] });
  expect(
    await failureMessage(setUpBlueprint(analyst, agentId, state.local, state.mcp, options)),
  ).toContain("Review");
  expect(state.connections).toEqual([]);
  expect(state.given).toEqual([]);
  expect(state.saved).toEqual([]);
});

test("managed install revalidates visible approved tools and uses only the submitted ID", async () => {
  const state = desktop();
  const connection: ManagedConnection = {
    id: "selected",
    name: "Not Exa",
    tier: "personal",
    endpoint: "https://mcp.exa.ai/mcp",
    auth: "none",
    tools: ["web_search_exa", "web_fetch_exa"],
    connected: true,
    canManage: true,
    agentIds: [],
  };
  let visible = [connection];
  const assigned: string[] = [];
  const options = {
    selections: { "public-web": { kind: "managed" as const, connectionId: connection.id } },
    managed: {
      list: async () => visible,
      assign: async (id: string, agent: string) => {
        assigned.push(`${id}/${agent}`);
      },
    },
  };
  await setUpBlueprint(analyst, agentId, state.local, state.mcp, options);
  expect(assigned).toEqual([`selected/${agentId}`]);
  visible = [{ ...connection, id: "replacement", tier: "workspace" }];
  expect(
    await failureMessage(setUpBlueprint(analyst, agentId, state.local, state.mcp, options)),
  ).toContain("Review");
  visible = [{ ...connection, tools: ["web_search_exa"] }];
  expect(
    await failureMessage(setUpBlueprint(analyst, agentId, state.local, state.mcp, options)),
  ).toContain("Review");
  visible = [{ ...connection, connected: false }];
  expect(
    await failureMessage(setUpBlueprint(analyst, agentId, state.local, state.mcp, options)),
  ).toContain("Review");
  expect(assigned).toEqual([`selected/${agentId}`]);
  expect(state.connections).toEqual([]);
});

test.each([false, true])(
  "explicit local setup probes before granting a new connection (rejected: %s)",
  async (rejected) => {
    const state = desktop();
    const existing = desktop({ exa: [] });
    let created = false;
    state.mcp.list = async () => (created ? existing.mcp.list() : []);
    state.mcp.save = async (input) => {
      state.connections.push(input);
      created = true;
      return { id: "exa" };
    };
    const probes: string[] = [];
    const mcp = {
      ...state.mcp,
      test: async (connectionId: string) => {
        probes.push(connectionId);
        if (rejected) throw new Error("Probe unavailable.");
        return state.mcp.test();
      },
    };
    const result = setUpBlueprint(analyst, agentId, state.local, mcp, {
      selections: { "public-web": { kind: "local" } },
    });
    if (rejected) expect(await failureMessage(result)).toBe("Probe unavailable.");
    else await result;
    expect(probes).toEqual(["exa"]);
    expect(state.connections).toEqual([
      {
        connection: { name: "Exa", transport: "http", url: marketplaceExaUrl },
      },
    ]);
    expect(state.given).toEqual(rejected ? [] : [`exa/${agentId}`]);
  },
);

test("signed-out or missing-secret local connections are not recommended or granted", async () => {
  const state = desktop({ exa: [] });
  const [view] = await state.mcp.list();
  if (view!.connection.transport === "stdio") throw new Error("Expected HTTP fixture.");
  const oauth: McpConnectionView = {
    ...view!,
    signIn: "signed-out",
    connection: { ...view!.connection, auth: { type: "oauth" } },
  };
  let probes = 0;
  const mcp = {
    test: async () => {
      probes++;
      return state.mcp.test();
    },
  };
  expect((await desktopBlueprintCandidate(oauth, mcp)).ready).toBe(false);
  const keyed: McpConnectionView = {
    ...view!,
    connection: {
      id: "keyed",
      name: "Exa",
      transport: "http",
      url: marketplaceExaUrl,
      headers: {},
      secretHeaders: ["X-Api-Key"],
      auth: { type: "none" },
    },
  };
  expect((await desktopBlueprintCandidate(keyed, mcp)).assignable).toBe(false);
  expect(probes).toBe(0);
});

test("a familiar managed display name does not establish Exa identity", () => {
  const candidate = managedBlueprintCandidate({
    id: "spoof",
    name: "Exa",
    tier: "workspace",
    endpoint: "https://other.test/mcp",
    auth: "none",
    tools: ["web_search_exa", "web_fetch_exa"],
    connected: true,
    canManage: true,
    agentIds: [],
  });
  expect(candidate.providerId).toBe("");
});
