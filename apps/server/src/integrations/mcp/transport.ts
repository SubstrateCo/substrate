import { ManagedMcpTransportError, safeFetch, validateEndpoint } from "./egress";
import { clientInfo, formCapabilities, invoke, type Invocation } from "./elicitation";
import {
  assertSchemaUnchanged,
  boundedSchemaValidator,
  isReadOnlyTool,
  isManagedTool,
  providerWrites,
  validateToolArguments,
  type RemoteTool,
  type ToolArguments,
} from "./tool-policy";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import type { JsonSchemaType } from "@modelcontextprotocol/sdk/validation/types.js";
import { Effect, Option, Semaphore } from "effect";
import { z } from "zod";

type Connection = { endpoint: string; headers: Record<string, string>; googleWorkspace?: boolean };
const operations = Semaphore.makeUnsafe(16);

const statelessCall = z.object({
  method: z.literal("tools/call"),
  params: z.object({
    name: z.string(),
    _meta: z.object({ "io.modelcontextprotocol/protocolVersion": z.string() }),
  }),
});

class DispatchDenied extends Error {
  constructor(readonly denial: Error) {
    super("Dispatch denied.");
  }
}

async function withClient<T>(
  connection: Connection,
  action: (client: Client, signal: AbortSignal) => Promise<T>,
  fetchUpstream: typeof safeFetch,
  invocation?: Invocation,
): Promise<T> {
  const approvedEndpoint = validateEndpoint(connection.endpoint).href;
  const operation = Effect.gen(function* () {
    const client = yield* Effect.acquireRelease(
      Effect.try({
        try: () =>
          new Client(clientInfo, {
            capabilities: invocation?.elicit ? formCapabilities : {},
            jsonSchemaValidator: boundedSchemaValidator,
          }),
        catch: () => new ManagedMcpTransportError("upstream"),
      }),
      (client) => cleanup(() => client.close(), "Managed MCP client close failed."),
    );
    const { transport, signal } = yield* Effect.acquireRelease(
      Effect.try({
        try: () => createTransport(approvedEndpoint, connection, fetchUpstream, invocation),
        catch: () => new ManagedMcpTransportError("upstream"),
      }),
      ({ transport }) =>
        cleanup(() => transport.terminateSession(), "Managed MCP session termination failed."),
    );
    return yield* Effect.tryPromise({
      try: async () => {
        await client.connect(transport, { signal, timeout: 15_000 });
        return action(client, signal);
      },
      catch: (error) => {
        if (error instanceof DispatchDenied) return error;
        if (error instanceof ManagedMcpTransportError) return error;
        // SDK errors may contain upstream bodies, URLs, or credentials.
        return new ManagedMcpTransportError("upstream");
      },
    });
  });
  try {
    const result = await Effect.runPromise(
      operation.pipe(Effect.scoped, operations.withPermitsIfAvailable(1)),
    );
    if (Option.isNone(result)) throw new ManagedMcpTransportError("concurrency");
    return result.value;
  } catch (error) {
    if (error instanceof DispatchDenied) throw error.denial;
    throw error;
  }
}

function cleanup(close: () => Promise<void>, warning: string) {
  return Effect.tryPromise({
    try: close,
    catch: () => warning,
  }).pipe(Effect.catch((message) => Effect.sync(() => console.warn(message))));
}

function createTransport(
  approvedEndpoint: string,
  connection: Connection,
  fetchUpstream: typeof safeFetch,
  invocation?: Invocation,
) {
  const signal = AbortSignal.any([
    AbortSignal.timeout(invocation?.elicit ? 50_000 : 30_000),
    ...(invocation?.signal ? [invocation.signal] : []),
  ]);
  let requests = 0;
  const transport = new StreamableHTTPClientTransport(new URL(approvedEndpoint), {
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
      const call =
        invocation?.elicit && init?.method === "POST"
          ? statelessCall.safeParse(JSON.parse(z.string().parse(init.body))).data
          : undefined;
      const headers = new Headers(init?.headers);
      // SDK v1 sends the initialize version. Google validates each stateless call against its body.
      if (connection.googleWorkspace && call) {
        headers.set(
          "mcp-protocol-version",
          call.params._meta["io.modelcontextprotocol/protocolVersion"],
        );
        headers.set("mcp-method", call.method);
        headers.set("mcp-name", call.params.name);
      }
      return fetchUpstream(
        String(url),
        {
          ...init,
          headers,
          signal: AbortSignal.any([signal, ...(init?.signal ? [init.signal] : [])]),
        },
        Boolean(call),
      );
    },
  });
  return { transport, signal };
}

async function listTools(client: Client, { endpoint, googleWorkspace }: Connection) {
  const tools: { remote: RemoteTool; tool: Tool }[] = [];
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
      const reviewedWrite =
        googleWorkspace === true && providerWrites.get(endpoint)?.has(tool.name) === true;
      const remoteTool: RemoteTool = {
        name: tool.name,
        inputSchema: tool.inputSchema,
        readOnly: !reviewedWrite && isReadOnlyTool(endpoint, tool),
        ...(reviewedWrite && { reviewedWrite: true }),
      };
      if (tool.description) remoteTool.description = tool.description.slice(0, 4096);
      tools.push({ remote: remoteTool, tool });
    }
    if (!result.nextCursor) return tools;
    if (cursors.has(result.nextCursor)) throw new ManagedMcpTransportError("pagination");
    cursors.add(result.nextCursor);
    cursor = result.nextCursor;
  }
  throw new ManagedMcpTransportError("pagination");
}

type ToolCall = Connection &
  Invocation & {
    tool: string;
    arguments: ToolArguments;
    expectedInputSchema?: JsonSchemaType;
    beforeDispatch?: () => Promise<void>;
  };

export function createRemoteTransport(fetchUpstream: typeof safeFetch) {
  return {
    discoverTools: (connection: Connection): Promise<RemoteTool[]> =>
      withClient(
        connection,
        async (client) => (await listTools(client, connection)).map((entry) => entry.remote),
        fetchUpstream,
      ),
    // oxlint-disable-next-line deslop/no-unknown-returns -- Gateway contract carries provider output to the service's result parser, including adapter-specific results.
    callTool: (input: ToolCall): Promise<unknown> =>
      withClient(
        input,
        async (client, signal) => {
          const entry = (await listTools(client, input)).find(
            (candidate) => candidate.remote.name === input.tool,
          );
          if (!entry || !isManagedTool(entry.remote))
            throw new ManagedMcpTransportError("read_only");
          if (
            Boolean(entry.remote.reviewedWrite) !== Boolean(input.reviewedWrite) ||
            (input.reviewedWrite &&
              (!input.beforeDispatch || !input.elicit || !input.expectedInputSchema))
          )
            throw new ManagedMcpTransportError("read_only");
          const tool = entry.remote;
          assertSchemaUnchanged(input.expectedInputSchema, tool.inputSchema);
          validateToolArguments(tool.inputSchema, input.arguments);
          const beforeDispatch = async () => {
            try {
              await input.beforeDispatch?.();
            } catch (error) {
              throw new DispatchDenied(
                error instanceof Error ? error : new Error("Dispatch denied."),
              );
            }
          };
          return invoke(client, entry.tool, input.arguments, { ...input, beforeDispatch }, signal);
        },
        fetchUpstream,
        input,
      ),
  };
}

export const { discoverTools, callTool } = createRemoteTransport(safeFetch);
