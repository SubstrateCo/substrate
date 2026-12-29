import type { McpConnectionTest, McpTransport } from "@substrate/contracts/harness-runtime";

import { extractWWWAuthenticateParams } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import {
  getDefaultEnvironment,
  StdioClientTransport,
} from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { FetchLike, Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { Icon } from "@modelcontextprotocol/sdk/types.js";
import { Data, Effect } from "effect";

export type ProbeTarget =
  | { transport: "stdio"; command: string; args: string[]; environment: Record<string, string> }
  | { transport: Exclude<McpTransport, "stdio">; url: string; headers: Record<string, string> };

const probeTimeoutMs = 20_000;
const maxTools = 500;

function transportFor(target: ProbeTarget, request: FetchLike): Transport {
  if (target.transport === "stdio")
    return new StdioClientTransport({
      command: target.command,
      args: target.args,
      env: { ...getDefaultEnvironment(), ...target.environment },
      stderr: "ignore",
    });
  const requestInit = { headers: target.headers };
  return target.transport === "http"
    ? new StreamableHTTPClientTransport(new URL(target.url), { requestInit, fetch: request })
    : // oxlint-disable-next-line typescript/no-deprecated -- legacy SSE servers still exist; connections can choose this transport.
      new SSEClientTransport(new URL(target.url), {
        requestInit,
        fetch: request,
        eventSourceInit: {
          fetch: (url, init) =>
            request(url, {
              ...init,
              headers: { ...Object.fromEntries(new Headers(init.headers)), ...target.headers },
            }),
        },
      });
}

/** The SDK reports a rejected token only in the error text. */
const unauthorized = (text: string) => /\b401\b|unauthori[sz]ed|invalid_token/i.test(text);

export interface ProbeResult {
  test: McpConnectionTest;
  challenge?: ReturnType<typeof extractWWWAuthenticateParams> & { scheme?: string };
  /** The icons the server names in its serverInfo. */
  icons: Icon[];
}

class ProbeError extends Data.TaggedError("ProbeError")<{ cause: unknown }> {}

async function listTools(
  client: Client,
  target: ProbeTarget,
  signal: AbortSignal,
  request: FetchLike,
): Promise<ProbeResult> {
  const transport = transportFor(target, request);
  await client.connect(transport, { signal, timeout: probeTimeoutMs });
  const tools: { name: string; description?: string }[] = [];
  let cursor: string | undefined;
  do {
    signal.throwIfAborted();
    const page = await client.listTools(cursor ? { cursor } : {}, { signal });
    for (const tool of page.tools) {
      if (tools.length === maxTools) break;
      tools.push(
        tool.description ? { name: tool.name, description: tool.description } : { name: tool.name },
      );
    }
    cursor = page.nextCursor;
  } while (cursor && tools.length < maxTools);
  const server = client.getServerVersion();
  const icons = server?.icons ?? [];
  return server?.name
    ? { test: { status: "connected", serverName: server.name, tools }, icons }
    : { test: { status: "connected", tools }, icons };
}

/** Connects like a harness would and lists the server's tools. */
export function probeConnection(target: ProbeTarget, signal?: AbortSignal): Promise<ProbeResult> {
  let challenge: ProbeResult["challenge"];
  const request: FetchLike = async (url, init) => {
    const response = await fetch(url, init);
    if (response.status === 401) {
      const scheme = response.headers
        .get("www-authenticate")
        ?.trim()
        .split(/\s+/, 1)[0]
        ?.toLowerCase();
      challenge = { scheme, ...extractWWWAuthenticateParams(response) };
    }
    return response;
  };
  const probe = Effect.acquireUseRelease(
    Effect.sync(() => new Client({ name: "Substrate", version: "1.0.0" })),
    (client) =>
      Effect.tryPromise({
        try: (signal) => listTools(client, target, signal, request),
        catch: (cause) => new ProbeError({ cause }),
      }).pipe(Effect.timeout(probeTimeoutMs)),
    (client) => Effect.promise(() => client.close().catch(() => {})),
  );
  return Effect.runPromise(
    probe.pipe(
      Effect.match({
        onSuccess: (result) => result,
        onFailure: (failure): ProbeResult => {
          if (failure._tag === "TimeoutError")
            return {
              test: { status: "failed", message: "The server did not answer in 20 seconds." },
              icons: [],
            };
          const error = failure.cause;
          const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
          if (target.transport !== "stdio" && (challenge || unauthorized(text)))
            return {
              challenge,
              test: { status: "sign-in-required", message: "The server asked for a sign-in." },
              icons: [],
            };
          const message =
            error instanceof Error && error.message
              ? error.message
              : "The server could not be reached.";
          return { test: { status: "failed", message: message.slice(0, 500) }, icons: [] };
        },
      }),
    ),
    { signal },
  );
}
