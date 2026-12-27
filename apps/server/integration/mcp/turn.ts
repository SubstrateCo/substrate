import type { ServerToolName } from "@substrate/contracts/agent-tools/tools";
import type { JsonObject } from "@substrate/contracts/harness-runtime";

import { claimOne, host, registerDevice, deviceHeaders } from "../test-support/agent-work";
import { result, type WorkspaceClient } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { expect } from "@playwright/test";

export async function startToolCall({ request, organizationId }: WorkspaceClient, body: string) {
  const installationId = crypto.randomUUID();
  await registerDevice(request, installationId);
  const headers = { origin: appOrigin, "x-substrate-installation": installationId };
  const agent = await result<{ id: string }>(
    await request.post("/api/v1/agents/actors/save", {
      headers,
      data: { name: "Assistant", instructions: "Help", harness: "opencode", enabled: true },
    }),
  );
  const dm = await result<{ id: string }>(
    await request.post("/api/v1/messaging/conversations", {
      headers,
      data: { organizationId, kind: "agent_dm", agentIds: [agent.id] },
    }),
  );
  await result(
    await request.post("/api/v1/messaging/messages", {
      headers,
      data: { organizationId, conversationId: dm.id, body },
    }),
  );
  const home = host(request, organizationId, installationId);
  const {
    turn: { id: turnId, attempt },
  } = await claimOne(home);
  expect((await home(`host/turns/${turnId}/start`, { attempt })).ok()).toBe(true);
  return (tool: ServerToolName, input: JsonObject) =>
    request.post("/api/v1/mcp/call", {
      headers: { ...headers, ...deviceHeaders(request, installationId) },
      data: { organizationId, agentId: agent.id, turn: { turnId, attempt }, tool, input },
    });
}
