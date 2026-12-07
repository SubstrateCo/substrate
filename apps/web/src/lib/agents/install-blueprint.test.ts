import type { SaveSkillInput } from "@substrate/contracts/agents";
import { marketplaceExaUrl, marketplaceTemplate } from "@substrate/contracts/agents/marketplace";
import type { McpConnectionView } from "@substrate/contracts/harness-runtime";

import { setUpBlueprint } from "./install-blueprint";
import type { LocalConfigurationController } from "@/lib/desktop/agents/local-configuration-controller";
import type { McpConnectionSave } from "@/lib/desktop/agents/mcp-connections";
import { expect, test } from "bun:test";

const agentId = "0b0e3f0a-8f0f-4c59-9d0f-2f5f5c9f7a11";
const chief = marketplaceTemplate("chief-bot")!;
const analyst = marketplaceTemplate("research-analyst")!;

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
  await setUpBlueprint(chief, agentId, late.local, late.mcp, async () => {});
  expect(late.saved).toHaveLength(4);
  const never = desktop({ resetFailures: 5 });
  const failure = await setUpBlueprint(chief, agentId, never.local, never.mcp, async () => {}).then(
    () => undefined,
    (error: Error) => error,
  );
  expect(failure?.message).toBe("Harness unavailable.");
  expect(never.saved).toEqual([]);
});

test("Research Analyst gets one keyless Exa connection, shared by later copies", async () => {
  const first = desktop();
  await setUpBlueprint(analyst, agentId, first.local, first.mcp);
  expect(first.connections).toEqual([
    { connection: { name: "Exa", transport: "http", url: marketplaceExaUrl }, agentId },
  ]);
  const copy = desktop({ exa: ["another-agent"] });
  await setUpBlueprint(analyst, agentId, copy.local, copy.mcp);
  expect(copy.connections).toEqual([]);
  expect(copy.given).toEqual([`exa/${agentId}`]);
  const retry = desktop({ exa: [agentId] });
  await setUpBlueprint(analyst, agentId, retry.local, retry.mcp);
  expect(retry.given).toEqual([]);
});
