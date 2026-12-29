import type { ManagedGatewayRequest } from "@substrate/contracts/mcp-connections";
import {
  excelOAuthTenant,
  excelReadRangeArguments,
} from "@substrate/contracts/mcp-connections/excel";
import { managedMcp } from "@substrate/database";
import type { Database } from "@substrate/database/trusted";

import { callManagedTool, discoverManagedTools } from "../../integrations/mcp/dispatch";
import type { Form } from "../../integrations/mcp/elicitation";
import { isManagedTool, validateToolArguments } from "../../integrations/mcp/tool-policy";
import type { CommittedPublisher } from "../../shared/committed";
import type { DeviceScope } from "../../shared/scope/types";
import { ServiceError, serviceResult } from "../../shared/service-result";
import {
  ConnectionChangedError,
  connectionHeaders,
  connectionView,
  upstream,
} from "../mcp-connections/service";
import { approvalCard, requestDecision } from "./owner-input";
import { headerSecrets, redactRemoteResult } from "./redaction";
import { createHash } from "node:crypto";
import { z } from "zod";

export function createManagedGatewayService({
  db,
  publish,
}: {
  db: Database;
  publish: CommittedPublisher;
}) {
  async function dispatch(
    scope: DeviceScope,
    input: ManagedGatewayRequest,
    operation: "list" | "describe" | "call",
    cancellation?: AbortSignal,
  ) {
    const expiresAt = new Date(Date.now() + 45_000);
    const signal = AbortSignal.any([
      AbortSignal.timeout(50_000),
      ...(cancellation ? [cancellation] : []),
    ]);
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
      signal.throwIfAborted();
      const current = await managedMcp.authorize(db, authorization);
      signal.throwIfAborted();
      if (
        current.id !== connection.id ||
        current.revision !== connection.revision ||
        current.grantVersion !== grantVersion
      )
        throw new ConnectionChangedError();
    };
    if (connection.auth === "oauth") await assertCurrent();
    const excel = excelOAuthTenant(connection) !== undefined;
    const tools = await upstream(() => discoverManagedTools(connection, headers));
    const allowed = tools.filter(
      (tool) => connection.tools.includes(tool.name) && isManagedTool(tool),
    );
    const secrets = headerSecrets(headers);
    if (operation === "list") {
      await assertCurrent();
      return { result: redactRemoteResult(allowed, secrets) };
    }
    const tool = allowed.find((candidate) => candidate.name === input.tool);
    if (!tool)
      throw new ServiceError("FORBIDDEN", "This tool is not approved for this connection.");
    if (operation === "describe") {
      await assertCurrent();
      return { result: redactRemoteResult(tool, secrets) };
    }
    const args = structuredClone(input.arguments ?? {});
    try {
      if (excel) {
        // JSON Schema cannot express the rectangular cell budget.
        excelReadRangeArguments.parse(args);
      } else {
        validateToolArguments(tool.inputSchema, args);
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
          arguments: args,
          reviewedWrite: tool.reviewedWrite === true,
        }),
      )
      .digest("hex");
    await managedMcp.reserve(db, {
      ...authorization,
      tool: tool.name,
      requestId: input.requestId,
      fingerprint,
    });
    const write = tool.reviewedWrite === true;
    const ask = async (form: Form | undefined, cancellation: AbortSignal) => {
      await assertCurrent();
      const detail = JSON.stringify({
        connection: connection.name,
        account: connection.googleAccount && {
          email: connection.googleAccount.email,
          alias: connection.googleAccount.alias,
        },
        connectionId: connection.id,
        tool: tool.name,
        arguments: args,
      });
      return requestDecision(
        db,
        scope,
        publish,
        {
          ...authorization,
          tool: tool.name,
          revision: connection.revision,
          grantVersion,
          expiresAt,
        },
        approvalCard(detail, form),
        cancellation,
        secrets,
      );
    };
    let outcome: "succeeded" | "failed" | "uncertain" = "failed";
    const invocation = { dispatched: false };
    try {
      await assertCurrent();
      if (write) {
        if ((await ask(undefined, signal)).action !== "accept")
          throw new ServiceError("FORBIDDEN", "The owner did not approve this write.");
        await assertCurrent();
      }
      const result = await upstream(() =>
        callManagedTool({
          connection,
          headers,
          tool: tool.name,
          arguments: args,
          expectedInputSchema: tool.inputSchema,
          reviewedWrite: write,
          signal,
          elicit: ask,
          beforeDispatch: async () => {
            await assertCurrent();
            invocation.dispatched = true;
          },
        }),
      );
      if (z.object({ isError: z.literal(true) }).safeParse(result).success)
        outcome = write ? "uncertain" : "failed";
      else outcome = "succeeded";
      await assertCurrent();
      if (outcome === "uncertain")
        throw new ServiceError("CONFLICT", "Provider reported an error.");
      return { result: redactRemoteResult(result, secrets) };
    } catch (error) {
      if (write && invocation.dispatched) {
        if (outcome !== "succeeded") outcome = "uncertain";
        throw new ServiceError(
          "CONFLICT",
          "The remote change may have occurred. Verify the result with the owner. Do not retry.",
        );
      }
      throw error;
    } finally {
      try {
        await managedMcp.settle(db, { ...context, requestId: input.requestId, outcome });
      } catch {
        // A lost acknowledgement can leave either a reservation or a committed outcome.
        console.warn("Managed MCP settlement unconfirmed.", outcome);
      }
    }
  }
  return {
    list: (scope: DeviceScope, input: ManagedGatewayRequest) =>
      serviceResult(() => dispatch(scope, input, "list")),
    describe: (scope: DeviceScope, input: ManagedGatewayRequest) =>
      serviceResult(() => dispatch(scope, input, "describe")),
    call: (scope: DeviceScope, input: ManagedGatewayRequest, signal?: AbortSignal) =>
      serviceResult(() => dispatch(scope, input, "call", signal)),
  };
}
export type ManagedGatewayService = ReturnType<typeof createManagedGatewayService>;
