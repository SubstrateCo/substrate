import { agentCatalogSchema, harnessCatalog } from "./catalog.ts";
import { defaultExecutionLimits } from "./input.ts";
import { expect, test } from "bun:test";

const common = {
  organizationId: "org-1",
  instructions: "",
  enabled: true,
  disabledApps: [],
  avatar: "100000",
};

test("one catalog parses agents of both kinds; a host's catalog keeps the harness agents only", () => {
  const catalog = agentCatalogSchema.parse({
    agents: [
      {
        ...common,
        kind: "harness",
        id: "agent-1",
        name: "Scout",
        harness: "opencode",
        maxConcurrentTurns: 3,
        executionLimits: defaultExecutionLimits,
        isDefault: true,
        substrateGuide: true,
      },
      {
        ...common,
        kind: "external",
        id: "assistant-1",
        name: "Muse",
        provider: "muse",
        label: null,
        verifiedAt: null,
        connection: {
          kind: "key",
          connectedAt: null,
          keyPrefix: null,
          keyCreatedAt: null,
          lastSeenAt: null,
          signalUrl: "missing",
          webhook: null,
          eventSubscriptions: { active: 0, refreshBefore: null },
        },
      },
    ],
    runSettings: [],
    serverUrl: "https://api.example.test",
  });
  expect(catalog.agents.map((agent) => agent.kind)).toEqual(["harness", "external"]);
  // A home desktop runs harness agents; an external agent's provider runs it.
  expect(harnessCatalog(catalog).agents.map((agent) => agent.id)).toEqual(["agent-1"]);
});
