import { defaultExecutionLimits } from "@substrate/contracts/agents";
import type { Committed } from "@substrate/database";

import { createEndpoints } from "../../shared/endpoint";
import { ServiceError } from "../../shared/service-result";
import { createTestScopes, createTestServices, scopeFixture } from "../../test-support";
import { createAgentsRoutes } from "./routes";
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

function post(body: string) {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  };
}

test("agent reads and avatar changes use the resolved owner repository without a workspace", async () => {
  const base = scopeFixture();
  const id = crypto.randomUUID();
  const avatar = "131005";
  const configuration = { ...input, kind: "harness" as const, id, organizationId: "org-a", avatar };
  const updateAgent = mock(async () => ({ result: configuration, hints: [] }));
  const catalog = { agents: [], organizations: [], runSettings: [] };
  const list = mock(async () => catalog);
  const scopes = createTestScopes({
    api: {
      getSession: async () => ({
        ...base.session,
        session: { ...base.session.session, activeOrganizationId: null },
      }),
      getActiveMemberRole: async () => ({ role: "owner" }),
    },
    repositories: {
      forVerifiedOwner: () => ({
        ...base.owner,
        agents: { ...base.owner.agents, list, updateAgent },
      }),
    },
  });
  const publish = async <T>(committed: Committed<T>) => committed.result;
  const service = createAgentService({ publish, apiURL: "https://api.example.test" });
  const routes = createAgentsRoutes(
    service,
    createEndpoints(scopes, publish),
    createTestServices().skillCatalog,
  );
  // The server adds its URL, where each external agent's MCP URL starts.
  const listed = await routes.request("/list", post(JSON.stringify({ allOrganizations: true })));
  expect(await listed.json()).toEqual({
    success: true,
    data: { ...catalog, serverUrl: "https://api.example.test" },
  });
  expect(list).toHaveBeenCalledWith({ allOrganizations: true });
  const updated = await routes.request("/actors/update", post(JSON.stringify({ id, avatar })));
  expect(await updated.json()).toEqual({
    success: true,
    data: configuration,
  });
  expect(updateAgent).toHaveBeenCalledWith({ id, avatar });
});

test("committed writes publish their hints and failed writes never publish", async () => {
  const base = scopeFixture();
  const saved = {
    ...input,
    kind: "harness" as const,
    id: crypto.randomUUID(),
    organizationId: base.organizationId,
    avatar: "100000",
  };
  const committed: Committed<typeof saved> = {
    result: saved,
    hints: [{ audience: ["user", base.userId], domain: "agents" }],
  };
  const published: string[] = [];
  const scopes = createTestScopes({
    repositories: {
      forVerifiedOwner: () => ({
        ...base.owner,
        agents: {
          ...base.owner.agents,
          saveAgent: async () => committed,
          deleteAgent: async () => {
            throw new ServiceError("FORBIDDEN", "Cannot delete.");
          },
        },
      }),
    },
  });
  const publish = async <T>(item: Committed<T>) => {
    published.push(...item.hints.map((hint) => hint.domain));
    return item.result;
  };
  const service = createAgentService({ publish, apiURL: "https://api.example.test" });
  const routes = createAgentsRoutes(
    service,
    createEndpoints(scopes, publish),
    createTestServices().skillCatalog,
  );
  const saveRes = await routes.request("/actors/save", post(JSON.stringify(input)));
  expect(await saveRes.json()).toEqual({ success: true, data: saved });
  expect(published).toEqual(["agents"]);
  const delRes = await routes.request("/actors/delete", post(JSON.stringify({ id: saved.id })));
  expect(await delRes.json()).toMatchObject({ success: false });
  expect(published).toEqual(["agents"]);
});
