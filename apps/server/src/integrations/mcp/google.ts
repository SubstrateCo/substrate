import {
  googleWorkspaceProducts,
  googleWorkspaceSelection,
  classifyGoogleWorkspaceTool,
  type GoogleWorkspaceService,
} from "@substrate/contracts/mcp-connections/google";

import { ManagedMcpTransportError } from "./egress";
import type { Invocation } from "./elicitation";
import { assertSchemaUnchanged, type RemoteTool } from "./tool-policy";
import { callTool, discoverTools } from "./transport";
import { Effect } from "effect";

type GoogleConnection = Parameters<typeof googleWorkspaceSelection>[0];

export function createGoogleWorkspaceAdapter(
  transport: { discoverTools: typeof discoverTools; callTool: typeof callTool } = {
    discoverTools: (input) => discoverTools(input),
    callTool: (input) => callTool(input),
  },
) {
  async function catalog(
    connection: GoogleConnection,
    headers: Record<string, string>,
    tool?: string,
  ) {
    const selection = googleWorkspaceSelection(connection);
    if (!selection) throw new ManagedMcpTransportError("google_registration");
    const { services, access } = selection;
    const selected = tool ? services.filter((service) => tool.startsWith(`${service}.`)) : services;
    if (!selected.length) throw new ManagedMcpTransportError("google_tool");
    async function discover(service: GoogleWorkspaceService) {
      const product = googleWorkspaceProducts[service];
      const tools = await transport.discoverTools({
        endpoint: product.endpoint,
        headers,
        googleWorkspace: true,
      });
      const names = new Set<string>();
      return tools.flatMap((remote) => {
        const bare = remote.name.startsWith(`${service}.`)
          ? remote.name.slice(service.length + 1)
          : remote.name;
        const kind = classifyGoogleWorkspaceTool(product.endpoint, remote.name);
        const read = kind === "read" && remote.readOnly;
        const write =
          kind === "write" &&
          access === "write" &&
          !remote.readOnly &&
          remote.reviewedWrite === true;
        if (!read && !write) return [];
        const name = `${service}.${bare}`;
        if (names.has(name)) throw new ManagedMcpTransportError("google_catalog");
        names.add(name);
        return [{ endpoint: product.endpoint, remote, tool: { ...remote, name } }];
      });
    }
    const entries = await Effect.runPromise(
      Effect.forEach(
        selected,
        (service) =>
          Effect.tryPromise({
            try: () => discover(service),
            catch: (error) =>
              error instanceof ManagedMcpTransportError
                ? error
                : new ManagedMcpTransportError("upstream"),
          }),
        { concurrency: 4 },
      ),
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
      input: Invocation & {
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
      if (!entry || !!entry.tool.reviewedWrite !== !!input.reviewedWrite)
        throw new ManagedMcpTransportError("google_tool");
      assertSchemaUnchanged(input.expectedInputSchema, entry.tool.inputSchema);
      return transport.callTool({
        endpoint: entry.endpoint,
        googleWorkspace: true,
        ...(input.elicit && { elicit: input.elicit }),
        ...(input.signal && { signal: input.signal }),
        ...(input.reviewedWrite && { reviewedWrite: true }),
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
