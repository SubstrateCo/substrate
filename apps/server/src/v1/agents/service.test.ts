import { defaultExecutionLimits } from "@substrate/contracts/agents";
import type { Committed } from "@substrate/database";

import { ServiceError } from "../../shared/service-result";
import { scopeFixture } from "../../test-support";
import { createAgentService } from "./service";
import { expect, mock, test } from "bun:test";

const input = {
  name: "Helper",
  instructions: "Help",
  harness: "opencode" as const,
  enabled: true,
  disabledApps: [],
  substrateGuide: true,
  isDefault: false,
  maxConcurrentTurns: 3,
  executionLimits: defaultExecutionLimits,
};

test("agent reads and avatar changes use the resolved owner repository without a workspace", async () => {
  const scope = { ...scopeFixture(), organizationId: null };
  const id = crypto.randomUUID();
  const avatar = "131005";
  const configuration = { ...input, kind: "harness" as const, id, organizationId: "org-a", avatar };
  const updateAgent = mock(async () => ({ result: configuration, hints: [] }));
  const catalog = { agents: [], organizations: [], runSettings: [] };
  const list = mock(async () => catalog);
  scope.owner = {
    ...scope.owner,
    agents: { ...scope.owner.agents, list, updateAgent },
  };
  const service = createAgentService({
    publish: async (committed) => committed.result,
    apiURL: "https://api.example.test",
  });
  // The server adds its URL, where each external agent's MCP URL starts.
  expect(await service.listAgents(scope, { allOrganizations: true })).toEqual({
    success: true,
    data: { ...catalog, serverUrl: "https://api.example.test" },
  });
  expect(list).toHaveBeenCalledWith({ allOrganizations: true });
  expect(await service.updateAgent(scope, { id, avatar })).toEqual({
    success: true,
    data: configuration,
  });
  expect(updateAgent).toHaveBeenCalledWith({ id, avatar });
});

test("committed writes publish their hints and failed writes never publish", async () => {
  const scope = scopeFixture();
  const saved = {
    ...input,
    kind: "harness" as const,
    id: crypto.randomUUID(),
    organizationId: scope.organizationId!,
    avatar: "100000",
  };
  const committed: Committed<typeof saved> = {
    result: saved,
    hints: [{ audience: ["user", scope.userId], domain: "agents" }],
  };
  const published: string[] = [];
  scope.owner = {
    ...scope.owner,
    agents: {
      ...scope.owner.agents,
      saveAgent: async () => committed,
      deleteAgent: async () => {
        throw new ServiceError("FORBIDDEN", "Cannot delete.");
      },
    },
  };
  const service = createAgentService({
    publish: async (committed) => {
      published.push(...committed.hints.map((hint) => hint.domain));
      return committed.result;
    },
    apiURL: "https://api.example.test",
  });
  expect(await service.saveAgent(scope, input)).toEqual({ success: true, data: saved });
  expect(published).toEqual(["agents"]);
  expect(await service.deleteAgent(scope, { id: saved.id })).toMatchObject({ success: false });
  expect(published).toEqual(["agents"]);
});
