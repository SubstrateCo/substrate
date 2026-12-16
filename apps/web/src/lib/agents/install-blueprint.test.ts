import type { SaveSkillInput } from "@substrate/contracts/agents";
import { marketplaceExaUrl, marketplaceTemplate } from "@substrate/contracts/agents/marketplace";
import type { McpConnectionView } from "@substrate/contracts/harness-runtime";
import type { ManagedConnection } from "@substrate/contracts/mcp-connections";

import { desktopBlueprintCandidate, managedBlueprintCandidate } from "./blueprint-connections";
import { setUpBlueprint } from "./install-blueprint";
import type { LocalConfigurationController } from "@/lib/desktop/agents/local-configuration-controller";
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
  const saved: SaveSkillInput[] = [];
  const connections: McpConnectionSave[] = [];
  const given: string[] = [];
  const unused = () => Promise.reject(new Error("Not used."));
  const local: LocalConfigurationController = {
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
    async saveSkill(input) {
      saved.push(input);
    },
    deleteSkill: unused,
    chooseWorkspace: unused,
    clearWorkspace: unused,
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

test("writes every included skill and no connection for a blueprint without Exa", async () => {
  const { local, mcp, saved, connections } = desktop();
  await setUpBlueprint(chief, agentId, local, mcp);
  expect(saved.map((skill) => skill.name)).toEqual(chief.skills.map((skill) => skill.id));
  expect(saved[0]!.content).toBe(chief.skills[0]!.content);
  expect(connections).toEqual([]);
});

test("a retry keeps a skill that is already on disk", async () => {
  const { local, mcp, saved } = desktop({ onDisk: ["owner-brief"] });
  await setUpBlueprint(chief, agentId, local, mcp);
  expect(saved.map((skill) => skill.name)).toEqual(
    chief.skills.map((skill) => skill.id).filter((id) => id !== "owner-brief"),
  );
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

test("explicit local setup creates a keyless connection and probes before granting it", async () => {
  const state = desktop();
  const existing = desktop({ exa: [] });
  let created = false;
  state.mcp.list = async () => (created ? existing.mcp.list() : []);
  state.mcp.save = async (input) => {
    state.connections.push(input);
    created = true;
    return { id: "exa" };
  };
  await setUpBlueprint(analyst, agentId, state.local, state.mcp, {
    selections: { "public-web": { kind: "local" } },
  });
  expect(state.connections).toEqual([
    {
      connection: { name: "Exa", transport: "http", url: marketplaceExaUrl },
    },
  ]);
  expect(state.given).toEqual([`exa/${agentId}`]);
});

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
