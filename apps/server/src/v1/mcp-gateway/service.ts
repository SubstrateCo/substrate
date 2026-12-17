import type { ManagedGatewayRequest } from "@substrate/contracts/mcp-connections";
import {
  excelOAuthTenant,
  excelReadRangeArguments,
} from "@substrate/contracts/mcp-connections/excel";
import { selectedGoogleWorkspaceServices } from "@substrate/contracts/mcp-connections/google";
import { managedMcp } from "@substrate/database";
import type { Database } from "@substrate/database/trusted";

import { callExcelTool, discoverExcelTools } from "../../integrations/mcp/excel";
import {
  callGoogleWorkspaceTool,
  discoverGoogleWorkspaceTools,
} from "../../integrations/mcp/google";
import { validateToolArguments } from "../../integrations/mcp/tool-policy";
import { callTool, discoverTools } from "../../integrations/mcp/transport";
import type { DeviceScope } from "../../shared/scope/types";
import { ServiceError, serviceResult } from "../../shared/service-result";
import { connectionHeaders, connectionView, upstream } from "../mcp-connections/service";
import { headerSecrets, redactRemoteResult } from "./redaction";
import { createHash } from "node:crypto";

export function createManagedGatewayService({ db }: { db: Database }) {
  async function dispatch(
    scope: DeviceScope,
    input: ManagedGatewayRequest,
    operation: "list" | "describe" | "call",
  ) {
    const { organizationId, userId, installationId } = scope;
    if (installationId !== input.installationId || organizationId !== input.organizationId)
      throw new ServiceError("FORBIDDEN", "Invalid gateway context.");
    const context = {
      organizationId,
      userId,
      installationId,
      turnId: input.turnId,
      attempt: input.attempt,
      agentId: input.agentId,
    };
    if (operation === "list" && !input.connectionId) {
      const connections = await managedMcp.assigned(db, context);
      return { result: connections.map(connectionView) };
    }
    if (!input.connectionId || (operation !== "list" && !input.tool))
      throw new ServiceError("INVALID_INPUT", "Choose a connection and tool.");
    const authorization = { ...context, connectionId: input.connectionId, tool: input.tool };
    const connection = await managedMcp.authorize(db, authorization);
    const { headers, grantVersion } = await connectionHeaders(db, context, connection);
    const assertCurrent = async () => {
      const current = await managedMcp.authorize(db, authorization);
      if (current.revision !== connection.revision || current.grantVersion !== grantVersion)
        throw new ServiceError("CONFLICT", "The connection changed. Try again.");
    };
    if (connection.auth === "oauth") await assertCurrent();
    const excel = excelOAuthTenant(connection) !== undefined;
    const google = selectedGoogleWorkspaceServices(connection) !== undefined;
    const tools = await upstream(() => {
      if (excel) return discoverExcelTools({ endpoint: connection.endpoint, headers });
      if (google) return discoverGoogleWorkspaceTools({ connection, headers });
      return discoverTools({ endpoint: connection.endpoint, headers });
    });
    const allowed = tools.filter((tool) => connection.tools.includes(tool.name) && tool.readOnly);
    const secrets = headerSecrets(headers);
    if (operation === "list") {
      await assertCurrent();
      return { result: redactRemoteResult(allowed, secrets) };
    }
    const tool = allowed.find((candidate) => candidate.name === input.tool);
    if (!tool) throw new ServiceError("FORBIDDEN", "This tool is not approved for managed reads.");
    if (operation === "describe") {
      await assertCurrent();
      return { result: redactRemoteResult(tool, secrets) };
    }
    try {
      if (excel) {
        // JSON Schema cannot express the rectangular cell budget.
        excelReadRangeArguments.parse(input.arguments ?? {});
      } else {
        validateToolArguments(tool.inputSchema, input.arguments ?? {});
      }
    } catch {
      throw new ServiceError("INVALID_INPUT", "Tool arguments do not match its approved schema.");
    }
    const fingerprint = createHash("sha256")
      .update(
        JSON.stringify({
          connectionId: connection.id,
          revision: connection.revision,
          grantVersion,
          tool: tool.name,
          schema: tool.inputSchema,
          arguments: input.arguments ?? {},
        }),
      )
      .digest("hex");
    await managedMcp.reserve(db, {
      ...authorization,
      tool: tool.name,
      requestId: input.requestId,
      fingerprint,
    });
    try {
      await assertCurrent();
      const result = await upstream(() => {
        const dispatch = excel ? callExcelTool : callTool;
        const call = {
          connection,
          endpoint: connection.endpoint,
          headers,
          tool: tool.name,
          arguments: input.arguments ?? {},
          expectedInputSchema: tool.inputSchema,
          beforeDispatch: assertCurrent,
        };
        return google ? callGoogleWorkspaceTool(call) : dispatch(call);
      });
      await assertCurrent();
      const safeResult = redactRemoteResult(result, secrets);
      await managedMcp.settle(db, { ...context, requestId: input.requestId, outcome: "succeeded" });
      return { result: safeResult };
    } catch (error) {
      await managedMcp.settle(db, { ...context, requestId: input.requestId, outcome: "failed" });
      throw error;
    }
  }
  return {
    list: (scope: DeviceScope, input: ManagedGatewayRequest) =>
      serviceResult(() => dispatch(scope, input, "list")),
    describe: (scope: DeviceScope, input: ManagedGatewayRequest) =>
      serviceResult(() => dispatch(scope, input, "describe")),
    call: (scope: DeviceScope, input: ManagedGatewayRequest) =>
      serviceResult(() => dispatch(scope, input, "call")),
  };
}
export type ManagedGatewayService = ReturnType<typeof createManagedGatewayService>;
