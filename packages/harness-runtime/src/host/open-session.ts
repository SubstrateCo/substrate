import type {
  HarnessAgent,
  HarnessCommand,
  HarnessEventBody,
  HarnessSessionRef,
} from "@substrate/contracts/harness-runtime";

import {
  diagnosticError,
  diagnosticLog,
  type AcpDiagnosticFields,
  type AcpDiagnosticLog,
} from "../acp/connection/diagnostics.ts";
import { isMissingSession } from "../acp/requests/request-errors.ts";
import type { HostTools } from "../adapters/tool-label.ts";
import type { AdapterContext, EventScope, NativeAdapter } from "../adapters/types.ts";
import { prepareAgentFiles } from "../agent-folder/config.ts";
import { prefixFilePath } from "../agent-folder/prefix-files.ts";
import { HarnessError } from "../errors.ts";
import type { McpLease, McpLeaseOptions } from "../mcp/mcp.ts";
import type { SessionServers } from "../mcp/session-servers.ts";
import { nativeCall, NativeLifecycleError } from "../native.ts";
import { agentDirectory, keeperDirectory, workspaceDirectory } from "../paths.ts";
import { harnessDefinitions, type HarnessDefinition } from "../registry.ts";
import type {
  ConnectNative,
  EmitHostEvent,
  HostClock,
  LiveSession,
  SessionLifecycle,
} from "./types.ts";
import { Cause, Effect, Result } from "effect";

interface OpenSessionOptions {
  accountDirectory: string;
  clock: HostClock;
  connect: ConnectNative;
  issueLease?: (options: McpLeaseOptions) => McpLease;
  hostTools?: HostTools;
  servers: SessionServers;
  emit: EmitHostEvent;
  log?: AcpDiagnosticLog;
  authChanged(harness: HarnessAgent["harness"]): void;
  isDisposed(): boolean;
}

export function folderKind(folder: HarnessSessionRef["folder"]) {
  return folder === "main" ? "main" : "keeper";
}

export function releaseSessionResources(lifecycle: SessionLifecycle) {
  lifecycle.lease?.revoke();
  for (const route of lifecycle.routes ?? []) route.revoke();
}

/** Prepares an agent's folder and native connection; the session controller owns admission. */
export const openNativeSession = Effect.fn("harness.openSession")(function* (
  command: Extract<HarnessCommand, { type: "open" }>,
  agent: HarnessAgent,
  lifecycle: SessionLifecycle,
  options: OpenSessionOptions,
) {
  const keeper = folderKind(command.folder) === "keeper";
  const folder = keeper
    ? yield* nativeCall(() =>
        keeperDirectory(options.accountDirectory, command.organizationId, agent.id),
      )
    : yield* nativeCall(() =>
        agentDirectory(options.accountDirectory, command.organizationId, agent.id),
      );
  const definition: HarnessDefinition = harnessDefinitions[agent.harness];
  const path = command.workspace;
  const workspace = path
    ? yield* nativeCall(() => workspaceDirectory(options.accountDirectory, path))
    : undefined;
  yield* prepareAgentFiles(
    folder,
    keeper ? { ...agent, instructions: "", managedSkills: [] } : agent,
    {
      replaceInstructions: true,
      resetInstructions: keeper,
    },
  );
  const prefix =
    workspace && !definition.managedEnvironment
      ? `${command.prefix}\n${agent.instructions}`
      : command.prefix;
  const tools = agent.tools?.[folderKind(command.folder)];
  const lease = tools
    ? options.issueLease?.({
        organizationId: command.organizationId,
        agentId: agent.id,
        sessionId: command.sessionId,
        tools,
        folder,
        workingFolder: workspace,
      })
    : undefined;
  lifecycle.lease = lease;
  const routes: NonNullable<SessionLifecycle["routes"]> = [];
  lifecycle.routes = routes;
  let live: LiveSession | undefined;
  const scope = { sessionId: command.sessionId, organizationId: command.organizationId };
  const diagnostics: AcpDiagnosticFields = {
    ...scope,
    agentId: agent.id,
    harness: agent.harness,
    turnId: null,
    generation: null,
  };
  const log = diagnosticLog(options.log, diagnostics);
  log("harness.session.opening", { level: "info", resume: !!command.nativeSessionId });
  return yield* Effect.gen(function* () {
    const mcpServers = yield* nativeCall(() =>
      options.servers.resolve(command, routes, (body) => options.emit(scope, body)),
    );
    if (lifecycle.state === "closing") releaseSessionResources(lifecycle);
    const context: AdapterContext = {
      log,
      authChanged: () => {
        if (!options.isDisposed() && lifecycle.state !== "closing")
          options.authChanged(agent.harness);
      },
      model: keeper ? (agent.memoryModel ?? agent.model) : agent.model,
      directory: workspace ?? folder,
      managedDirectory: workspace && folder,
      lease,
      hostTools: options.hostTools,
      mcpServers,
      emit: (body: HarnessEventBody, eventScope: EventScope = "turn") =>
        options.emit(scope, body, eventScope === "turn" ? live?.turn : undefined),
    };
    let adapter: NativeAdapter;
    let resumed = Boolean(command.nativeSessionId);
    const connection = yield* Effect.result(
      nativeCall(() => options.connect(agent.harness, context, prefix, command.nativeSessionId)),
    );
    if (Result.isSuccess(connection)) adapter = connection.success;
    else {
      const error = connection.failure.cause;
      if (!command.nativeSessionId) return yield* connection.failure;
      log("harness.session.resume-failed", {
        level: "warn",
        ...diagnosticError(error),
        nativeSessionId: command.nativeSessionId,
      });
      if (command.requireResume)
        return yield* Effect.fail(
          new HarnessError("resume-failed", "The native session could not be resumed.", {
            cause: error,
          }),
        );
      if (!isMissingSession(error, command.nativeSessionId)) return yield* connection.failure;
      log("harness.session.resume-fallback", { level: "warn", reason: "session-not-found" });
      adapter = yield* nativeCall(() => options.connect(agent.harness, context, prefix));
      resumed = false;
    }
    const ref: HarnessSessionRef = {
      id: command.sessionId,
      organizationId: command.organizationId,
      agentId: agent.id,
      harness: agent.harness,
      nativeSessionId: adapter.nativeSessionId,
      folder: command.folder,
      capabilities: { ...adapter.capabilities },
      resumed,
    };
    live = Object.assign(lifecycle, {
      diagnostics,
      log,
      ref,
      agent,
      adapter,
      epoch: command.epoch,
      mcpServers: JSON.stringify(command.mcpServers),
      workspace: command.workspace,
      lease,
      idleSince: options.clock.now(),
      folder,
      prefixFile: prefixFilePath(prefix),
    });
    return live;
  }).pipe(
    Effect.onError((cause) =>
      Effect.sync(() => {
        const error = Cause.squash(cause);
        log("harness.session.open-failed", {
          level: "error",
          ...diagnosticError(error instanceof NativeLifecycleError ? error.cause : error),
        });
        releaseSessionResources(lifecycle);
      }),
    ),
  );
});
