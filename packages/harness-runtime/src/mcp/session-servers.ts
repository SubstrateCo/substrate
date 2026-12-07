import type { HarnessCommand, HarnessEventBody } from "@substrate/contracts/harness-runtime";

import type { ResolvedMcpServer } from "../adapters/types.ts";
import { HarnessError } from "../errors.ts";
import {
  createMcpProxy,
  type McpCredentialSource,
  type McpProxy,
  type McpProxyLease,
} from "./mcp-proxy.ts";

/** Native agents get local environments or proxy tokens, never remote server credentials. */
export function createSessionServers(
  credentials?: McpCredentialSource,
  startProxy: (credentials: McpCredentialSource) => Promise<McpProxy> = createMcpProxy,
) {
  let proxy: Promise<McpProxy> | undefined;
  let closed = false;
  let closing: Promise<void> | undefined;
  const assertOpen = () => {
    if (closed) throw new HarnessError("disposed", "MCP session servers are closed.");
  };
  return {
    async resolve(
      command: Extract<HarnessCommand, { type: "open" }>,
      routes: McpProxyLease[],
      notice: (body: HarnessEventBody) => void,
    ): Promise<ResolvedMcpServer[]> {
      assertOpen();
      const resolved: ResolvedMcpServer[] = [];
      const leftOut = (name: string, reason: string) =>
        notice({
          type: "error",
          code: "mcp-unavailable",
          message: `${name} was left out: ${reason}`,
        });
      for (const server of command.mcpServers) {
        if (server.credentials && !credentials) {
          leftOut(server.name, "its credentials are not available here.");
          continue;
        }
        if (server.transport === "stdio") {
          const environment = { ...server.environment };
          if (server.credentials) {
            const secrets = await credentials!({
              organizationId: command.organizationId,
              connectionId: server.id,
            }).catch(() => undefined);
            assertOpen();
            if (secrets?.status !== "ready") {
              leftOut(server.name, "its saved secrets could not be read.");
              continue;
            }
            Object.assign(environment, secrets.environment);
          }
          resolved.push({
            name: server.name,
            transport: "stdio",
            command: server.command,
            args: server.args ?? [],
            environment,
          });
        } else if (!server.credentials) {
          resolved.push({
            name: server.name,
            transport: server.transport,
            url: server.url,
            headers: server.headers ?? {},
          });
        } else {
          if (!proxy) {
            const starting = startProxy(credentials!);
            proxy = starting;
            // A failed start is not kept: the next session tries again.
            void starting.catch(() => {
              if (proxy === starting) proxy = undefined;
            });
          }
          const current = await proxy;
          assertOpen();
          const route = current.issue({
            organizationId: command.organizationId,
            connectionId: server.id,
            name: server.name,
            transport: server.transport,
            url: server.url,
            headers: server.headers ?? {},
          });
          routes.push(route);
          resolved.push({
            name: server.name,
            transport: server.transport,
            url: route.url,
            headers: { Authorization: `Bearer ${route.token}` },
          });
        }
      }
      return resolved;
    },
    close() {
      closed = true;
      closing ??= (async () => {
        await (await proxy?.catch(() => undefined))?.close();
      })();
      return closing;
    },
  };
}

export type SessionServers = ReturnType<typeof createSessionServers>;
