import type {
  McpCredentialRequest,
  McpCredentials,
  McpTransport,
} from "@substrate/contracts/harness-runtime";

import { runtimeLimits } from "../limits.ts";
import { nativeCall, type Lifecycle } from "../native.ts";
import { shutdown, listen } from "./loopback.ts";
import { Effect, Exit, FiberSet, Scope } from "effect";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { Readable, Transform } from "node:stream";
import type { ReadableStream } from "node:stream/web";
import { StringDecoder } from "node:string_decoder";
import { z } from "zod";

const {
  proxyMaxBodyBytes: maxBodyBytes,
  headersTimeoutMs,
  routeIdBytes,
  routeTokenBytes,
} = runtimeLimits.mcp;
const unavailableCode = -32001;

/** Returns the secret headers and environment of a connection, from the desktop's vault. */
export type McpCredentialSource = (request: McpCredentialRequest) => Promise<McpCredentials>;

export interface McpProxyRoute {
  organizationId: string;
  connectionId: string;
  revision: number;
  name: string;
  transport: Exclude<McpTransport, "stdio">;
  url: string;
  /** Plain headers from the connection's settings. */
  headers: Record<string, string>;
}

export interface McpProxyLease {
  url: string;
  token: string;
  revoke(): void;
}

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
  lifetime: AbortController;
  cached?: Extract<McpCredentials, { status: "ready" }>;
  /** The refresh in flight. Requests that the server rejects together share it. */
  refreshing?: Lifecycle<McpCredentials>;
}

/**
 * A loopback reverse proxy between harnesses and remote MCP servers. A harness reaches a remote
 * server through a route with a per-session bearer token; the proxy adds the connection's
 * credentials to each upstream request, refreshes them once when the server rejects them, and
 * never returns them. Secrets stay out of harness configuration, process arguments and logs.
 */
export const createMcpProxy = Effect.fn("harness.mcpProxy")(function* (
  credentials: McpCredentialSource,
  options: { fetch?: typeof fetch } = {},
) {
  const send = options.fetch ?? fetch;
  const routes = new Map<string, RouteState>();
  const requests = yield* Scope.make();
  const runRequest = yield* FiberSet.makeRuntimePromise().pipe(Scope.provide(requests));
  let authority = "";

  const credentialsFor = Effect.fnUntraced(function* (route: RouteState, refresh: boolean) {
    if (!refresh && route.cached) return route.cached;
    if (refresh && route.refreshing) return yield* route.refreshing;
    route.cached = undefined;
    const request: McpCredentialRequest = {
      organizationId: route.organizationId,
      connectionId: route.connectionId,
      revision: route.revision,
    };
    if (refresh) request.refresh = true;
    const load = nativeCall(() => credentials(request)).pipe(
      Effect.tap((result) =>
        Effect.sync(() => {
          if (result.status === "ready" && routes.get(route.id) === route) route.cached = result;
        }),
      ),
    );
    if (!refresh) return yield* load;
    route.refreshing = yield* Effect.cached(
      load.pipe(
        Effect.ensuring(
          Effect.sync(() => {
            route.refreshing = undefined;
          }),
        ),
      ),
    );
    return yield* route.refreshing;
  });

  function signInRequired(response: ServerResponse, route: RouteState, body: Buffer | undefined) {
    const message = `${route.name} needs you to sign in again. Open the agent's MCP settings in Substrate and sign in.`;
    const id = body && jsonRpcRequestId(body);
    if (id !== undefined) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({ jsonrpc: "2.0", id, error: { code: unavailableCode, message } }),
      );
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
    const signal = AbortSignal.any([aborted.signal, route.lifetime.signal]);
    const revoked = () => {
      if (!response.headersSent) response.writeHead(503).end();
      else response.destroy();
    };
    route.lifetime.signal.addEventListener("abort", revoked, { once: true });
    response.on("close", () => {
      route.lifetime.signal.removeEventListener("abort", revoked);
      aborted.abort();
    });
    if (signal.aborted) {
      response.writeHead(404).end();
      return;
    }
    const upstream = await runRequest(
      Effect.gen(function* () {
        for (const refresh of [false, true]) {
          const secret = yield* credentialsFor(route, refresh).pipe(
            Effect.catch(() => Effect.succeed(undefined)),
          );
          if (signal.aborted) return;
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
          const result = yield* nativeCall(() =>
            send(target, {
              method: request.method,
              headers,
              body: body?.length ? new Uint8Array(body) : undefined,
              signal,
              redirect: "manual",
            }),
          ).pipe(Effect.catch(() => Effect.succeed(undefined)));
          if (!result) {
            if (!response.headersSent) response.writeHead(502).end();
            return;
          }
          if (result.status !== 401) return result;
          const stream = result.body;
          if (stream) yield* nativeCall(() => stream.cancel()).pipe(Effect.ignore);
        }
        signInRequired(response, route, body);
      }),
    );
    if (!upstream) return;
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
    let stream: Readable = Readable.fromWeb(
      upstream.body as typeof upstream.body & ReadableStream<Uint8Array>,
    );
    stream.on("error", () => response.destroy());
    const legacyStream =
      route.transport === "sse" &&
      request.method === "GET" &&
      headers["content-type"]?.startsWith("text/event-stream");
    if (legacyStream)
      stream = stream
        .pipe(endpointRewriter((data) => rewriteEndpoint(data, route, target)))
        .on("error", () => response.destroy());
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
  server.headersTimeout = headersTimeoutMs;
  const port = yield* listen(server, 0, "MCP proxy listener failed").pipe(
    Effect.onError((cause) => Scope.close(requests, Exit.failCause(cause))),
  );
  authority = `127.0.0.1:${port}`;

  return {
    issue(route: McpProxyRoute): McpProxyLease {
      const id = randomBytes(routeIdBytes).toString("hex");
      const state: RouteState = {
        ...route,
        id,
        token: randomBytes(routeTokenBytes).toString("hex"),
        lifetime: new AbortController(),
      };
      routes.set(id, state);
      return {
        url: `http://${authority}/r/${id}`,
        token: state.token,
        revoke: () => {
          routes.delete(id);
          state.cached = undefined;
          state.lifetime.abort();
        },
      };
    },
    close: Effect.fnUntraced(function* () {
      routes.clear();
      yield* shutdown(server).pipe(Effect.ensuring(Scope.close(requests, Exit.void)));
    }),
  };
});
export type McpProxy = Effect.Success<ReturnType<typeof createMcpProxy>>;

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
  const decoder = new StringDecoder("utf8");
  let buffered = "";
  let event = "";
  const line = (text: string) => {
    if (text === "") event = "";
    else if (text.startsWith("event:")) event = text.slice("event:".length).trim();
    else if (event === "endpoint" && text.startsWith("data:"))
      return `data: ${rewrite(text.slice("data:".length))}`;
    return text;
  };
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      buffered += decoder.write(chunk);
      const lines = buffered.split(/\r?\n/);
      buffered = lines.pop() ?? "";
      done(null, lines.map((text) => `${line(text)}\n`).join(""));
    },
    flush(done) {
      buffered += decoder.end();
      done(null, buffered ? line(buffered) : "");
    },
  });
}
