import { defaultExecutionLimits } from "@substrate/contracts/agents";

import { appFixture, createClientApp, createTestScopes, scopeFixture } from "../../test-support";
import { expect, test } from "bun:test";

test("agent avatar changes accept only stored avatar codes", async () => {
  const deps = appFixture();
  const scope = scopeFixture();
  const changes: unknown[] = [];
  deps.scopes = createTestScopes({
    api: {
      getSession: async () => scope.session,
      getActiveMemberRole: async () => ({ role: "owner" }),
    },
    repositories: {
      forVerifiedOwner: () => ({
        ...scope.owner,
        agents: {
          ...scope.owner.agents,
          updateAgent: async (input) => {
            changes.push(input);
            return {
              result: {
                kind: "harness",
                id: input.id,
                organizationId: scope.organizationId,
                avatar: input.avatar ?? "131005",
                name: "Helper",
                instructions: "",
                harness: "claude",
                enabled: true,
                disabledApps: [],
                substrateGuide: true,
                isDefault: false,
                maxConcurrentTurns: 3,
                executionLimits: defaultExecutionLimits,
              },
              hints: [],
            };
          },
        },
      }),
    },
  });
  const app = createClientApp(deps);
  const id = crypto.randomUUID();
  const change = (avatar: string | { body: string }) =>
    app.request("/api/v1/agents/actors/update", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
      body: JSON.stringify({ id, avatar }),
    });
  for (const avatar of ["231005", "1z1005", "13100", { body: "circle" }])
    expect((await change(avatar)).status).toBe(400);
  expect(changes).toEqual([]);
  expect((await change("131005")).status).toBe(200);
  expect(changes).toEqual([{ id, avatar: "131005" }]);
});
