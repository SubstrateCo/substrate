import type { HarnessCommand, HarnessEventBody } from "@substrate/contracts/harness-runtime";
import { harnessMcpServerSchema } from "@substrate/contracts/harness-runtime";

import type { ResolvedMcpServer } from "../adapters/types.ts";
import { HarnessError } from "../errors.ts";
import { nativeCall, type Lifecycle } from "../native.ts";
import { createMcpProxy, type McpCredentialSource, type McpProxy } from "./mcp-proxy.ts";
import { Cause, Effect } from "effect";

/** Native agents get local environments or proxy tokens, never remote server credentials. */
export function createSessionServers(
  credentials?: McpCredentialSource,
  startProxy: (credentials: McpCredentialSource) => Lifecycle<McpProxy> = createMcpProxy,
) {
  let proxy: Lifecycle<McpProxy> | undefined;
  let closed = false;
  let closing: Lifecycle<void> | undefined;
  const assertOpen = Effect.fnUntraced(function* () {
    if (closed)
      return yield* Effect.fail(new HarnessError("disposed", "MCP session servers are closed."));
  });
  return {
    resolve: Effect.fn("harness.resolveServers")(function* (
      command: Extract<HarnessCommand, { type: "open" }>,
      notice: (body: HarnessEventBody) => void,
    ) {
      yield* assertOpen();
      const resolved: ResolvedMcpServer[] = [];
      const leftOut = (name: string, reason: string) =>
        notice({
          type: "error",
          code: "mcp-unavailable",
          message: `${name} was left out: ${reason}`,
        });
      for (const candidate of command.mcpServers) {
        const parsed = harnessMcpServerSchema.safeParse(candidate);
        if (!parsed.success) {
          leftOut("A local MCP connection", "its configuration is invalid. Repair or remove it.");
          continue;
        }
        const server = parsed.data;
        const revision = server.revision;
        if (server.credentials && (!credentials || revision === undefined)) {
          leftOut(server.name, "its credentials are not available here.");
          continue;
        }
        if (server.transport === "stdio") {
          const environment = { ...server.environment };
          if (server.credentials && revision !== undefined) {
            const secrets = yield* nativeCall(() =>
              credentials!({
                organizationId: command.organizationId,
                connectionId: server.id,
                revision,
              }),
            ).pipe(Effect.catch(() => Effect.succeed(undefined)));
            yield* assertOpen();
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
        } else if (!server.credentials || revision === undefined) {
          resolved.push({
            name: server.name,
            transport: server.transport,
            url: server.url,
            headers: server.headers ?? {},
          });
        } else {
          let current: McpProxy | undefined;
          const route = yield* Effect.gen(function* () {
            if (!proxy) {
              proxy = yield* Effect.cached(startProxy(credentials!));
            }
            current = yield* proxy;
            yield* assertOpen();
            return current.issue({
              organizationId: command.organizationId,
              connectionId: server.id,
              revision,
              name: server.name,
              transport: server.transport,
              url: server.url,
              headers: server.headers ?? {},
            });
          }).pipe(
            Effect.catchCause((cause) => {
              if (Cause.hasInterrupts(cause) || closed) return Effect.failCause(cause);
              if (!current) proxy = undefined;
              leftOut(server.name, "its local credential proxy is unavailable. Try again.");
              return Effect.succeed(undefined);
            }),
          );
          yield* assertOpen();
          if (!route) continue;
          yield* Effect.addFinalizer(() => Effect.sync(() => route.revoke()));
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
    close: Effect.fnUntraced(function* () {
      closed = true;
      if (!proxy) return;
      closing ??= yield* Effect.cached(
        proxy.pipe(
          Effect.catch(() => Effect.succeed(undefined)),
          Effect.flatMap((current) => (current ? current.close() : Effect.void)),
        ),
      );
      yield* closing;
    }),
  };
}

export type SessionServers = ReturnType<typeof createSessionServers>;
