import type { McpCredentialRequest, McpCredentials } from "@substrate/contracts/harness-runtime";

import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Readable, Transform } from "node:stream";
import type { ReadableStream } from "node:stream/web";
import { z } from "zod";

/** Returns the secret headers and environment of a connection, from the desktop's vault. */
export type McpCredentialSource = (request: McpCredentialRequest) => Promise<McpCredentials>;

export interface McpProxyRoute {
  organizationId: string;
  connectionId: string;
  name: string;
  transport: "http" | "sse";
  url: string;
  /** Plain headers from the connection's settings. */
  headers: Record<string, string>;
}

export interface McpProxyLease {
  url: string;
  token: string;
  revoke(): void;
}

const tcpAddress = z.object({ port: z.number() });
const maxBodyBytes = 4 * 1024 * 1024;
/** Request headers a harness may send through. Credentials come only from the vault. */
const forwardedRequestHeaders = [
  "accept",
  "content-type",
  "last-event-id",
  "mcp-method",
  "mcp-name",
  "mcp-protocol-version",
  "mcp-session-id",
];
/** Response headers passed back. WWW-Authenticate is dropped so harnesses never start OAuth. */
const forwardedResponseHeaders = [
  "cache-control",
  "content-type",
  "mcp-protocol-version",
  "mcp-session-id",
  "retry-after",
];
const jsonRpcId = z.object({ id: z.union([z.string(), z.number()]) });

interface RouteState extends McpProxyRoute {
  id: string;
  token: string;
  cached?: Extract<McpCredentials, { status: "ready" }>;
}

/**
 * A loopback reverse proxy between harnesses and remote MCP servers. A harness reaches a remote
 * server through a route with a per-session bearer token; the proxy adds the connection's
 * credentials to each upstream request, refreshes them once when the server rejects them, and
 * never returns them. Secrets stay out of harness configuration, process arguments and logs.
 */
export async function createMcpProxy(
  credentials: McpCredentialSource,
  options: { fetch?: typeof fetch } = {},
) {
  const send = options.fetch ?? fetch;
  const routes = new Map<string, RouteState>();
  let authority = "";

  async function credentialsFor(route: RouteState, refresh: boolean) {
    if (!refresh && route.cached) return route.cached;
    route.cached = undefined;
    const request: McpCredentialRequest = {
      organizationId: route.organizationId,
      connectionId: route.connectionId,
    };
    if (refresh) request.refresh = true;
    const result = await credentials(request);
    if (result.status === "ready" && routes.get(route.id) === route) route.cached = result;
    return result;
  }

  function signInRequired(response: ServerResponse, route: RouteState, body: Buffer | undefined) {
    const message = `${route.name} needs you to sign in again. Open the agent's MCP settings in Substrate and sign in.`;
    const id = body && jsonRpcRequestId(body);
    if (id !== undefined) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32001, message } }));
      return;
    }
    response.writeHead(503, { "content-type": "text/plain" }).end(message);
  }

  function upstreamUrl(route: RouteState, rest: string | undefined) {
    if (rest === undefined) return new URL(route.url);
    const base = new URL(route.url);
    const target = new URL(rest, base.origin);
    return target.origin === base.origin ? target : undefined;
  }

  async function handle(request: IncomingMessage, response: ServerResponse) {
    if (request.headers.host !== authority || request.headers.origin !== undefined) {
      response.writeHead(403).end();
      return;
    }
    const match = /^\/r\/([a-f0-9]{32})(?:\/~(\/.*))?$/.exec(request.url ?? "");
    const route = match ? routes.get(match[1]!) : undefined;
    const candidate = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.authorization ?? "")?.[1];
    if (
      !route ||
      !candidate ||
      !timingSafeEqual(Buffer.from(route.token), Buffer.from(candidate))
    ) {
      response.writeHead(route ? 401 : 404).end();
      return;
    }
    const target = upstreamUrl(route, match?.[2]);
    if (!target) {
      response.writeHead(404).end();
      return;
    }
    let body: Buffer | undefined;
    if (request.method !== "GET" && request.method !== "HEAD") {
      const chunks: Buffer[] = [];
      let bytes = 0;
      // SAFETY: a request stream without setEncoding() yields Buffers.
      for await (const chunk of request as AsyncIterable<Buffer>) {
        bytes += chunk.length;
        if (bytes > maxBodyBytes) {
          response.writeHead(413).end();
          return;
        }
        chunks.push(chunk);
      }
      body = Buffer.concat(chunks);
    }
    const aborted = new AbortController();
    response.on("close", () => aborted.abort());
    let upstream: Response | undefined;
    for (const refresh of [false, true]) {
      const secret = await credentialsFor(route, refresh).catch(() => undefined);
      if (!secret) {
        response.writeHead(502).end();
        return;
      }
      if (secret.status === "sign-in-required") {
        signInRequired(response, route, body);
        return;
      }
      const headers = new Headers();
      for (const name of forwardedRequestHeaders)
        for (const value of request.headersDistinct[name] ?? []) headers.append(name, value);
      for (const [name, value] of Object.entries(route.headers)) headers.set(name, value);
      for (const [name, value] of Object.entries(secret.headers)) headers.set(name, value);
      upstream = await send(target, {
        method: request.method,
        headers,
        body: body?.length ? new Uint8Array(body) : undefined,
        signal: aborted.signal,
        redirect: "manual",
      }).catch(() => undefined);
      if (!upstream) {
        if (!response.headersSent) response.writeHead(502).end();
        return;
      }
      if (upstream.status !== 401) break;
      await upstream.body?.cancel().catch(() => {});
    }
    if (!upstream || upstream.status === 401) {
      signInRequired(response, route, body);
      return;
    }
    const headers: Record<string, string> = {};
    for (const name of forwardedResponseHeaders) {
      const value = upstream.headers.get(name);
      if (value !== null) headers[name] = value;
    }
    response.writeHead(upstream.status, headers);
    if (!upstream.body) {
      response.end();
      return;
    }
    // SAFETY: a fetch body is a byte stream; the DOM and node:stream/web types name it differently.
    let stream: Readable = Readable.fromWeb(upstream.body as ReadableStream<Uint8Array>);
    const legacyStream =
      route.transport === "sse" &&
      request.method === "GET" &&
      headers["content-type"]?.startsWith("text/event-stream");
    if (legacyStream)
      stream = stream.pipe(endpointRewriter((data) => rewriteEndpoint(data, route, target)));
    stream.on("error", () => response.destroy());
    stream.pipe(response);
  }

  /** The legacy SSE transport names its POST endpoint in an event; send POSTs through here too. */
  function rewriteEndpoint(data: string, route: RouteState, target: URL) {
    let endpoint: URL;
    try {
      endpoint = new URL(data.trim(), target);
    } catch {
      return data;
    }
    if (endpoint.origin !== new URL(route.url).origin) return data;
    return `http://${authority}/r/${route.id}/~${endpoint.pathname}${endpoint.search}`;
  }

  const server = createServer((request, response) => {
    handle(request, response).catch(() => {
      if (!response.headersSent) response.writeHead(500).end();
      else response.destroy();
    });
  });
  server.headersTimeout = 10_000;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = tcpAddress.safeParse(server.address());
  if (!address.success) throw new Error("MCP proxy listener failed");
  authority = `127.0.0.1:${address.data.port}`;

  return {
    issue(route: McpProxyRoute): McpProxyLease {
      const id = randomBytes(16).toString("hex");
      const state: RouteState = { ...route, id, token: randomBytes(32).toString("hex") };
      routes.set(id, state);
      return {
        url: `http://${authority}/r/${id}`,
        token: state.token,
        revoke: () => {
          routes.delete(id);
        },
      };
    },
    async close() {
      routes.clear();
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    },
  };
}
export type McpProxy = Awaited<ReturnType<typeof createMcpProxy>>;

/** The ID of a JSON-RPC request body, or undefined for a notification, batch or other body. */
function jsonRpcRequestId(body: Buffer) {
  try {
    const parsed = jsonRpcId.safeParse(JSON.parse(body.toString("utf8")));
    return parsed.success ? parsed.data.id : undefined;
  } catch {
    return undefined;
  }
}

/** Rewrites the data of `endpoint` events in a server-sent event stream. */
function endpointRewriter(rewrite: (data: string) => string) {
  let buffered = "";
  let event = "";
  const line = (text: string) => {
    if (text === "") event = "";
    else if (text.startsWith("event:")) event = text.slice(6).trim();
    else if (event === "endpoint" && text.startsWith("data:"))
      return `data: ${rewrite(text.slice(5))}`;
    return text;
  };
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      buffered += chunk.toString("utf8");
      const lines = buffered.split(/\r?\n/);
      buffered = lines.pop() ?? "";
      done(null, lines.map((text) => `${line(text)}\n`).join(""));
    },
    flush(done) {
      done(null, buffered ? line(buffered) : "");
    },
  });
}
