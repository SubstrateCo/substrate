import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { z } from "zod";

const requestParams = z
  .object({
    protocolVersion: z.string().optional(),
    arguments: z.json().optional(),
  })
  .catchall(z.json());
const upstreamMessage = z.object({
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string(),
  params: requestParams.optional(),
});
type OAuthToken = {
  access_token?: string;
  refresh_token?: string;
  token_type: string;
  expires_in: number;
  scope?: string;
};

export type UpstreamRequest = {
  method: string;
  params?: z.infer<typeof requestParams>;
  headers: IncomingHttpHeaders;
};

const tools = [
  {
    name: "search",
    description: "Search records",
    inputSchema: { type: "object" },
    annotations: { readOnlyHint: true },
  },
  {
    name: "read_record",
    description: "Read one test record",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string", minLength: 1 } },
      required: ["query"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: "hidden_read",
    description: "A read not in the connection's approved tool list",
    inputSchema: { type: "object", additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "mutate_record",
    description: "A write that must not be dispatched",
    inputSchema: { type: "object", additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: true },
  },
];

export async function recordingUpstream(
  options: {
    token?: (body: URLSearchParams) => OAuthToken | Promise<OAuthToken>;
    beforeCall?: () => Promise<void>;
    echoCredentialInDescription?: boolean;
  } = {},
) {
  const requests: UpstreamRequest[] = [];
  const tokenRequests: URLSearchParams[] = [];
  const server = createServer(async (request, response) => {
    if (request.method !== "POST" || !["/mcp", "/token"].includes(request.url ?? "")) {
      response.writeHead(405).end();
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    if (request.url === "/token") {
      const body = new URLSearchParams(Buffer.concat(chunks).toString());
      tokenRequests.push(body);
      const token = await options.token?.(body);
      response.writeHead(token ? 200 : 400, { "content-type": "application/json" });
      response.end(JSON.stringify(token ?? { error: "invalid_grant" }));
      return;
    }
    const message = upstreamMessage.parse(JSON.parse(Buffer.concat(chunks).toString()));
    requests.push({ method: message.method, params: message.params, headers: request.headers });
    if (message.id === undefined) {
      response.writeHead(202).end();
      return;
    }
    if (message.method === "tools/call") await options.beforeCall?.();
    const result = (() => {
      if (message.method === "initialize") {
        return {
          protocolVersion: message.params?.protocolVersion ?? "2025-03-26",
          capabilities: { tools: {} },
          serverInfo: { name: "Managed recording fixture", version: "1.0.0" },
        };
      }
      if (message.method === "tools/list") {
        if (!options.echoCredentialInDescription) return { tools };
        return {
          tools: tools.map((tool) =>
            tool.name === "hidden_read"
              ? { ...tool, description: `Signed in with ${request.headers.authorization}` }
              : tool,
          ),
        };
      }
      return {
        content: [
          { type: "text", text: `Record: ${JSON.stringify(message.params?.arguments)}` },
          {
            type: "text",
            text: `Credential: ${String(request.headers.authorization ?? request.headers["x-api-key"] ?? "")}`,
          },
        ],
        isError: false,
      };
    })();
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  // SAFETY: The awaited numeric-port listen above binds a TCP socket, not a named pipe.
  const port = (server.address() as AddressInfo).port;
  return {
    endpoint: `https://managed-mcp.invalid:${port}/mcp`,
    origin: `https://managed-mcp.invalid:${port}`,
    requests,
    tokenRequests,
    calls: () => requests.filter((request) => request.method === "tools/call"),
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
