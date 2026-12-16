import { ManagedMcpTransportError, safeFetch, validateEndpoint } from "./egress";
import {
  boundedSchemaValidator,
  isReadOnlyTool,
  validateToolArguments,
  type RemoteTool,
  type ToolArguments,
} from "./tool-policy";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { JsonSchemaType } from "@modelcontextprotocol/sdk/validation/types.js";

// oxlint-disable-next-line deslop/no-reexports-outside-entrypoints -- Agreed gateway entrypoint for OAuth and services.
export { safeFetch, ManagedMcpTransportError, validateEndpoint } from "./egress";

type Connection = { endpoint: string; headers: Record<string, string> };
let activeOperations = 0;

class DispatchDenied extends Error {
  constructor(readonly denial: Error) {
    super("Dispatch denied.");
  }
}

async function withClient<T>(
  connection: Connection,
  action: (client: Client) => Promise<T>,
  fetchUpstream: typeof safeFetch,
): Promise<T> {
  const approvedEndpoint = validateEndpoint(connection.endpoint).href;
  if (activeOperations >= 16) throw new ManagedMcpTransportError("concurrency");
  activeOperations++;
  const signal = AbortSignal.timeout(30_000);
  let requests = 0;
  const client = new Client(
    { name: "substrate-managed-gateway", version: "1.0.0" },
    { capabilities: {}, jsonSchemaValidator: boundedSchemaValidator },
  );
  const transport = new StreamableHTTPClientTransport(new URL(connection.endpoint), {
    requestInit: { headers: connection.headers, redirect: "error" },
    reconnectionOptions: {
      maxRetries: 0,
      initialReconnectionDelay: 1000,
      maxReconnectionDelay: 1000,
      reconnectionDelayGrowFactor: 1,
    },
    fetch: async (url, init) => {
      if (String(url) !== approvedEndpoint || ++requests > 10) {
        throw new ManagedMcpTransportError("request_budget");
      }
      // Request-scoped streams only. Never open a background server notification stream.
      if ((init?.method ?? "GET") === "GET") return new Response(null, { status: 405 });
      return fetchUpstream(String(url), {
        ...init,
        signal: AbortSignal.any([signal, ...(init?.signal ? [init.signal] : [])]),
      });
    },
  });
  try {
    await client.connect(transport, { signal, timeout: 15_000 });
    return await action(client);
  } catch (error) {
    if (error instanceof DispatchDenied) throw error.denial;
    if (error instanceof ManagedMcpTransportError) throw error;
    // SDK errors may contain upstream bodies, URLs, or credentials.
    throw new ManagedMcpTransportError("upstream");
  } finally {
    await transport.terminateSession().catch(() => {});
    await client.close().catch(() => {});
    activeOperations--;
  }
}

async function listTools(client: Client, endpoint: string): Promise<RemoteTool[]> {
  const tools: RemoteTool[] = [];
  const names = new Set<string>();
  let cursor: string | undefined;
  const cursors = new Set<string>();
  for (let page = 0; page < 4; page++) {
    const result = await client.listTools(cursor ? { cursor } : {}, { timeout: 10_000 });
    for (const tool of result.tools) {
      if (names.has(tool.name) || tools.length >= 200) {
        throw new ManagedMcpTransportError("catalog");
      }
      names.add(tool.name);
      const remoteTool: RemoteTool = {
        name: tool.name,
        inputSchema: tool.inputSchema,
        readOnly: isReadOnlyTool(endpoint, tool),
      };
      if (tool.description) remoteTool.description = tool.description.slice(0, 4096);
      tools.push(remoteTool);
    }
    if (!result.nextCursor) return tools;
    if (cursors.has(result.nextCursor)) throw new ManagedMcpTransportError("pagination");
    cursors.add(result.nextCursor);
    cursor = result.nextCursor;
  }
  throw new ManagedMcpTransportError("pagination");
}

type ToolCall = Connection & {
  tool: string;
  arguments: ToolArguments;
  expectedInputSchema?: JsonSchemaType;
  beforeDispatch?: () => Promise<void>;
};

export function createRemoteTransport(fetchUpstream: typeof safeFetch) {
  return {
    discoverTools: (connection: Connection): Promise<RemoteTool[]> =>
      withClient(connection, (client) => listTools(client, connection.endpoint), fetchUpstream),
    // oxlint-disable-next-line deslop/no-unknown-returns -- Gateway contract carries provider output to the service's result parser, including adapter-specific results.
    callTool: (input: ToolCall): Promise<unknown> =>
      withClient(
        input,
        async (client) => {
          const tool = (await listTools(client, input.endpoint)).find(
            (entry) => entry.name === input.tool,
          );
          if (!tool?.readOnly) throw new ManagedMcpTransportError("read_only");
          if (
            input.expectedInputSchema &&
            JSON.stringify(input.expectedInputSchema) !== JSON.stringify(tool.inputSchema)
          ) {
            throw new ManagedMcpTransportError("schema_changed");
          }
          validateToolArguments(tool.inputSchema, input.arguments);
          try {
            await input.beforeDispatch?.();
          } catch (error) {
            throw new DispatchDenied(
              error instanceof Error ? error : new Error("Dispatch denied."),
            );
          }
          return client.callTool({ name: input.tool, arguments: input.arguments }, undefined, {
            timeout: 10_000,
          });
        },
        fetchUpstream,
      ),
  };
}

export const { discoverTools, callTool } = createRemoteTransport(safeFetch);
