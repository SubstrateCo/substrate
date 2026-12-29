import { success } from "@substrate/contracts/result";

import { sessionFixture } from "../../auth/test-support";
import { createTestScopes } from "../../test-support";
import { createMcpRoutes } from "./routes";
import type { McpService } from "./service";
import { expect, mock, test } from "bun:test";

function setup(session: ReturnType<typeof sessionFixture> | null) {
  const getSession = mock(async () => session);
  const callAgentTool = mock<McpService["callAgentTool"]>(async () => success({ ok: true }));
  const app = createMcpRoutes(
    { callAgentTool },
    createTestScopes({
      api: { getSession, getActiveMemberRole: async () => ({ role: "owner" }) },
    }),
  );
  return { app, getSession, callAgentTool };
}

test("anonymous MCP calls are rejected before the body is parsed", async () => {
  const { app, callAgentTool } = setup(null);
  const response = await app.request("/call", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{ not json",
  });
  expect(await response.json()).toMatchObject({
    success: false,
    error: { code: "UNAUTHENTICATED" },
  });
  expect(callAgentTool).not.toHaveBeenCalled();
});

test("signed-in MCP calls read the session once and reach the tool", async () => {
  const { app, getSession, callAgentTool } = setup(sessionFixture({ organizationId: "org" }));
  const response = await app.request("/call", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      tool: "get_records",
      input: {},
      organizationId: "org",
      agentId: crypto.randomUUID(),
      turn: { turnId: crypto.randomUUID(), attempt: 1 },
    }),
  });
  expect(await response.json()).toEqual({ success: true, data: { ok: true } });
  expect(getSession).toHaveBeenCalledTimes(1);
  expect(callAgentTool).toHaveBeenCalledTimes(1);
});
