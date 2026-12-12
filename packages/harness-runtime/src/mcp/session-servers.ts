import type { HarnessCommand, HarnessEventBody } from "@substrate/contracts/harness-runtime";

import type { ResolvedMcpServer } from "../adapters/types.ts";
import { HarnessError } from "../errors.ts";
import { nativeCall, runLifecycle } from "../native.ts";
import {
  createMcpProxy,
  type McpCredentialSource,
  type McpProxy,
  type McpProxyLease,
} from "./mcp-proxy.ts";
import { Effect } from "effect";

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
    resolve(
      command: Extract<HarnessCommand, { type: "open" }>,
      routes: McpProxyLease[],
      notice: (body: HarnessEventBody) => void,
    ): Promise<ResolvedMcpServer[]> {
      return runLifecycle(
        Effect.gen(function* () {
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
                const secrets = yield* nativeCall(() =>
                  credentials!({
                    organizationId: command.organizationId,
                    connectionId: server.id,
                  }),
                ).pipe(Effect.catch(() => Effect.succeed(undefined)));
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
                void starting.catch(() => {
                  if (proxy === starting) proxy = undefined;
                });
              }
              const pending = proxy;
              const current = yield* nativeCall(() => pending);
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
        }),
      );
    },
    close() {
      closed = true;
      const pending = proxy;
      closing ??= pending
        ? runLifecycle(
            nativeCall(() => pending).pipe(
              Effect.catch(() => Effect.succeed(undefined)),
              Effect.flatMap((current) =>
                current ? nativeCall(() => current.close()) : Effect.void,
              ),
            ),
          )
        : Promise.resolve();
      return closing;
    },
  };
}

export type SessionServers = ReturnType<typeof createSessionServers>;
