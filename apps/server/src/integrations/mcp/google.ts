import {
  googleWorkspaceProducts,
  selectedGoogleWorkspaceServices,
} from "@substrate/contracts/mcp-connections/google";

import type { RemoteTool } from "./tool-policy";
import { callTool, discoverTools, ManagedMcpTransportError } from "./transport";

type GoogleConnection = Parameters<typeof selectedGoogleWorkspaceServices>[0];

export function createGoogleWorkspaceAdapter(transport = { discoverTools, callTool }) {
  async function catalog(
    connection: GoogleConnection,
    headers: Record<string, string>,
    tool?: string,
  ) {
    const services = selectedGoogleWorkspaceServices(connection);
    if (!services) throw new ManagedMcpTransportError("google_registration");
    const selected = tool ? services.filter((service) => tool.startsWith(`${service}.`)) : services;
    if (!selected.length) throw new ManagedMcpTransportError("google_tool");
    const entries = await Promise.all(
      selected.map(async (service) => {
        const product = googleWorkspaceProducts[service];
        const tools = await transport.discoverTools({ endpoint: product.endpoint, headers });
        const names = new Set<string>();
        return tools.flatMap((remote) => {
          const bare = remote.name.startsWith(`${service}.`)
            ? remote.name.slice(service.length + 1)
            : remote.name;
          if (!remote.readOnly || !product.tools.includes(bare)) return [];
          const name = `${service}.${bare}`;
          if (names.has(name)) throw new ManagedMcpTransportError("google_catalog");
          names.add(name);
          return [{ endpoint: product.endpoint, remote, tool: { ...remote, name } }];
        });
      }),
    );
    return entries.flat();
  }
  return {
    async discoverGoogleWorkspaceTools(
      this: void,
      input: {
        connection: GoogleConnection;
        headers: Record<string, string>;
      },
    ): Promise<RemoteTool[]> {
      return (await catalog(input.connection, input.headers)).map((entry) => entry.tool);
    },
    async callGoogleWorkspaceTool(
      this: void,
      input: {
        connection: GoogleConnection;
        headers: Record<string, string>;
        tool: string;
        arguments: Parameters<typeof callTool>[0]["arguments"];
        expectedInputSchema?: Parameters<typeof callTool>[0]["expectedInputSchema"];
        beforeDispatch?: () => Promise<void>;
      },
    ): ReturnType<typeof callTool> {
      const entry = (await catalog(input.connection, input.headers, input.tool)).find(
        ({ tool }) => tool.name === input.tool,
      );
      if (!entry) throw new ManagedMcpTransportError("google_tool");
      if (
        input.expectedInputSchema &&
        JSON.stringify(input.expectedInputSchema) !== JSON.stringify(entry.tool.inputSchema)
      ) {
        throw new ManagedMcpTransportError("schema_changed");
      }
      return transport.callTool({
        endpoint: entry.endpoint,
        headers: input.headers,
        tool: entry.remote.name,
        arguments: input.arguments,
        expectedInputSchema: entry.remote.inputSchema,
        beforeDispatch: input.beforeDispatch,
      });
    },
  };
}

export const { discoverGoogleWorkspaceTools, callGoogleWorkspaceTool } =
  createGoogleWorkspaceAdapter();
