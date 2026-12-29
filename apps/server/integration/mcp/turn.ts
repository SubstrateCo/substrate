import type { ServerToolName } from "@substrate/contracts/agent-tools/tools";
import type { JsonObject } from "@substrate/contracts/harness-runtime";

import type { WorkspaceClient } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { runningTurn } from "./managed-support";

export async function startToolCall({ request, organizationId }: WorkspaceClient, body: string) {
  const {
    context: { installationId, agentId, turnId, attempt },
  } = await runningTurn(request, organizationId, body);
  const headers = { origin: appOrigin, "x-substrate-installation": installationId };
  return (tool: ServerToolName, input: JsonObject) =>
    request.post("/api/v1/mcp/call", {
      headers,
      data: { organizationId, agentId, turn: { turnId, attempt }, tool, input },
    });
}
