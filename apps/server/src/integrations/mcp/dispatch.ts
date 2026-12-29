import { excelOAuthTenant } from "@substrate/contracts/mcp-connections/excel";
import { selectedGoogleWorkspaceServices } from "@substrate/contracts/mcp-connections/google";

import type { Invocation } from "./elicitation";
import { callExcelTool, discoverExcelTools } from "./excel";
import { createGoogleWorkspaceAdapter, discoverGoogleWorkspaceTools } from "./google";
import type { RemoteTool, ToolArguments } from "./tool-policy";
import { callTool, discoverTools } from "./transport";
import type { JsonSchemaType } from "@modelcontextprotocol/sdk/validation/types.js";

type ManagedConnectionTarget = Parameters<typeof excelOAuthTenant>[0] &
  Parameters<typeof selectedGoogleWorkspaceServices>[0];

export function discoverManagedTools(
  connection: ManagedConnectionTarget,
  headers: Record<string, string>,
): Promise<RemoteTool[]> {
  if (excelOAuthTenant(connection))
    return discoverExcelTools({ endpoint: connection.endpoint, headers });
  if (selectedGoogleWorkspaceServices(connection))
    return discoverGoogleWorkspaceTools({ connection, headers });
  return discoverTools({ endpoint: connection.endpoint, headers });
}

type ManagedToolCall = Invocation & {
  connection: ManagedConnectionTarget;
  headers: Record<string, string>;
  tool: string;
  arguments: ToolArguments;
  expectedInputSchema?: JsonSchemaType;
  beforeDispatch?: () => Promise<void>;
};

// oxlint-disable-next-line deslop/no-unknown-returns -- Gateway contract carries provider output to the service's result parser, including adapter-specific results.
export function callManagedTool(input: ManagedToolCall): Promise<unknown> {
  const { connection, ...rest } = input;
  if (excelOAuthTenant(connection))
    return callExcelTool({ endpoint: connection.endpoint, ...rest });
  if (selectedGoogleWorkspaceServices(connection)) {
    // The adapter resolves the product endpoint and wire name. Bind the same
    // invocation to that final hop without sharing callbacks across clients.
    const { elicit, signal, reviewedWrite } = input;
    const adapter = createGoogleWorkspaceAdapter({
      discoverTools,
      callTool: (target) => callTool({ ...target, elicit, signal, reviewedWrite }),
    });
    return adapter.callGoogleWorkspaceTool(input);
  }
  return callTool({ endpoint: connection.endpoint, ...rest });
}
