import type { McpConnectionTest, McpTransport } from "@substrate/contracts/harness-runtime";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import {
  getDefaultEnvironment,
  StdioClientTransport,
} from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { Icon } from "@modelcontextprotocol/sdk/types.js";

export type ProbeTarget =
  | { transport: "stdio"; command: string; args: string[]; environment: Record<string, string> }
  | { transport: Exclude<McpTransport, "stdio">; url: string; headers: Record<string, string> };

const probeTimeoutMs = 20_000;
const maxTools = 500;

function transportFor(target: ProbeTarget): Transport {
  if (target.transport === "stdio")
    return new StdioClientTransport({
      command: target.command,
      args: target.args,
      env: { ...getDefaultEnvironment(), ...target.environment },
      stderr: "ignore",
    });
  const requestInit = { headers: target.headers };
  return target.transport === "http"
    ? new StreamableHTTPClientTransport(new URL(target.url), { requestInit })
    : // oxlint-disable-next-line typescript/no-deprecated -- legacy SSE servers still exist; connections can choose this transport.
      new SSEClientTransport(new URL(target.url), {
        requestInit,
        eventSourceInit: {
          fetch: (url, init) =>
            fetch(url, {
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
  /** The icons the server names in its serverInfo. */
  icons: Icon[];
}

/** Connects like a harness would and lists the server's tools. */
export async function probeConnection(target: ProbeTarget): Promise<ProbeResult> {
  const client = new Client({ name: "Substrate", version: "1.0.0" });
  const transport = transportFor(target);
  const timeout = AbortSignal.timeout(probeTimeoutMs);
  try {
    await client.connect(transport, { signal: timeout, timeout: probeTimeoutMs });
    const tools: { name: string; description?: string }[] = [];
    let cursor: string | undefined;
    do {
      const page = await client.listTools(cursor ? { cursor } : {}, { signal: timeout });
      for (const tool of page.tools)
        tools.push(
          tool.description
            ? { name: tool.name, description: tool.description }
            : { name: tool.name },
        );
      cursor = page.nextCursor;
    } while (cursor && tools.length < maxTools);
    const server = client.getServerVersion();
    const icons = server?.icons ?? [];
    return server?.name
      ? { test: { status: "connected", serverName: server.name, tools }, icons }
      : { test: { status: "connected", tools }, icons };
  } catch (error) {
    const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
    if (target.transport !== "stdio" && unauthorized(text))
      return {
        test: { status: "sign-in-required", message: "The server asked for a sign-in." },
        icons: [],
      };
    if (timeout.aborted)
      return {
        test: { status: "failed", message: "The server did not answer in 20 seconds." },
        icons: [],
      };
    const message =
      error instanceof Error && error.message ? error.message : "The server could not be reached.";
    return { test: { status: "failed", message: message.slice(0, 500) }, icons: [] };
  } finally {
    await client.close().catch(() => {});
  }
}
