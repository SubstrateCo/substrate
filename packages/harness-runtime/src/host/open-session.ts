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
import type { AdapterContext, EventScope, SessionAdapter } from "../adapters/types.ts";
import { prepareAgentInstructions } from "../agent-folder/config.ts";
import { prefixFilePath } from "../agent-folder/prefix-files.ts";
import { HarnessError } from "../errors.ts";
import type { McpLease, McpLeaseOptions } from "../mcp/mcp.ts";
import type { SessionServers } from "../mcp/session-servers.ts";
import { nativeCall, unwrapNativeError } from "../native.ts";
import {
  resolveAgentDirectory,
  resolveKeeperDirectory,
  resolveWorkspaceDirectory,
} from "../paths.ts";
import { harnessDefinitions, type connectHarness, type HarnessDefinition } from "../registry.ts";
import type {
  EmitHostEvent,
  HarnessHostOptions,
  HostClock,
  LiveSession,
  SessionLifecycle,
} from "./types.ts";
import { Cause, Effect, Result, Scope } from "effect";
import { readFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

interface OpenSessionOptions {
  accountDirectory: string;
  clock: HostClock;
  connect: typeof connectHarness;
  issueLease?: (options: McpLeaseOptions) => McpLease;
  hostTools?: HostTools;
  executionProbe?: HarnessHostOptions["executionProbe"];
  servers: SessionServers;
  emit: EmitHostEvent;
  log?: AcpDiagnosticLog;
  authChanged(harness: HarnessAgent["harness"]): void;
  isDisposed(): boolean;
}

export function folderKind(folder: HarnessSessionRef["folder"]) {
  return folder === "main" ? "main" : "keeper";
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
    ? yield* resolveKeeperDirectory(options.accountDirectory, command.organizationId, agent.id)
    : yield* resolveAgentDirectory(
        options.accountDirectory,
        command.organizationId,
        agent.id,
        agent.directoryName,
      );
  const definition: HarnessDefinition = harnessDefinitions[agent.harness];
  const path = command.workspace;
  const workspace = path
    ? yield* resolveWorkspaceDirectory(options.accountDirectory, path)
    : undefined;
  yield* prepareAgentInstructions(
    folder,
    keeper ? { ...agent, instructions: "", managedSkills: [] } : agent,
    {
      replaceInstructions: true,
      resetInstructions: keeper,
      log: options.log,
      managedFolder: {
        accountDirectory: options.accountDirectory,
        organizationId: command.organizationId,
        keeper,
      },
    },
  );
  const prefix =
    workspace && !definition.managedEnvironment
      ? `${command.prefix}\n${yield* nativeCall(() => readFile(join(folder, definition.instructions), "utf8"))}`
      : command.prefix;
  const tools = agent.tools?.[folderKind(command.folder)];
  const lease = tools
    ? options.issueLease?.({
        organizationId: command.organizationId,
        agentId: agent.id,
        agentName: agent.name,
        organizationName: agent.organizationName,
        sessionId: command.sessionId,
        tools,
        folder,
        workingFolder: workspace,
      })
    : undefined;
  if (lease)
    yield* Scope.addFinalizer(
      lifecycle.credentials,
      Effect.sync(() => lease.revoke()),
    );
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
    const mcpServers = yield* options.servers
      .resolve(command, (body) => options.emit(scope, body))
      .pipe(Scope.provide(lifecycle.mcpCredentials));
    let sessionTitle: string | undefined;
    if (keeper) sessionTitle = `${agent.sessionTitle ?? agent.name} · Memory`;
    else if (basename(dirname(folder)) === "_agents") sessionTitle = agent.sessionTitle;
    const context: AdapterContext = {
      log,
      replayFrom: command.replayFrom,
      authChanged: () => {
        if (!options.isDisposed() && lifecycle.state !== "closing")
          options.authChanged(agent.harness);
      },
      model: keeper ? (agent.memoryModel ?? agent.model) : agent.model,
      sessionTitle,
      directory: workspace ?? folder,
      managedDirectory: workspace && folder,
      lease,
      hostTools: options.hostTools,
      executionProbe: options.executionProbe && {
        command: options.executionProbe.command,
        cwd: options.executionProbe.cwd,
        observe: (match, eventScope) => {
          const turn = eventScope === "turn" ? live?.turn : undefined;
          if (!turn) return;
          options.executionProbe!.observe({
            ...match,
            sessionId: command.sessionId,
            turnId: turn.turnId,
            generation: turn.generation,
          });
        },
      },
      mcpServers,
      emit: (body: HarnessEventBody, eventScope: EventScope = "turn") =>
        options.emit(scope, body, eventScope === "turn" ? live?.turn : undefined),
    };
    let adapter: SessionAdapter;
    let disposition: HarnessSessionRef["disposition"] = command.nativeSessionId
      ? "resumed"
      : "created";
    const connection = yield* Effect.result(
      options.connect(agent.harness, context, prefix, command.nativeSessionId),
    );
    if (Result.isSuccess(connection)) adapter = connection.success;
    else {
      const error = unwrapNativeError(connection.failure);
      if (!command.nativeSessionId) return yield* Effect.fail(connection.failure);
      if (error instanceof HarnessError && error.code === "native-database-locked")
        return yield* Effect.fail(connection.failure);
      log("harness.session.resume-failed", {
        level: "warn",
        ...diagnosticError(error),
        nativeSessionId: command.nativeSessionId,
      });
      if (command.replayFrom) return yield* Effect.fail(connection.failure);
      if (command.requireResume)
        return yield* Effect.fail(
          new HarnessError("resume-failed", "The native session could not be resumed.", {
            cause: error,
          }),
        );
      if (!isMissingSession(error, command.nativeSessionId))
        return yield* Effect.fail(connection.failure);
      log("harness.session.resume-fallback", { level: "warn", reason: "session-not-found" });
      adapter = yield* options.connect(agent.harness, context, prefix);
      disposition = "fallback";
    }
    const ref: HarnessSessionRef = {
      id: command.sessionId,
      organizationId: command.organizationId,
      agentId: agent.id,
      harness: agent.harness,
      nativeSessionId: adapter.nativeSessionId,
      folder: command.folder,
      get capabilities() {
        return adapter.capabilities;
      },
      resumed: disposition === "resumed",
      disposition,
    };
    live = Object.assign(lifecycle, {
      diagnostics,
      log,
      ref,
      agent,
      adapter,
      epoch: command.epoch,
      mcpServers: structuredClone(command.mcpServers),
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
        log("harness.session.open-failed", {
          level: "error",
          ...diagnosticError(unwrapNativeError(Cause.squash(cause))),
        });
      }),
    ),
  );
});
