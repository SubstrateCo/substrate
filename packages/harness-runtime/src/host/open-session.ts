import type {
  HarnessAgent,
  HarnessCommand,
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
import type { AdapterContext } from "../adapters/types.ts";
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
import { Cause, Effect, Scope } from "effect";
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
  const { accountDirectory, executionProbe } = options;
  const { organizationId, sessionId, nativeSessionId } = command;
  const scope = { sessionId, organizationId };
  const kind = folderKind(command.folder);
  const keeper = kind === "keeper";
  const folder = keeper
    ? yield* resolveKeeperDirectory(accountDirectory, organizationId, agent.id)
    : yield* resolveAgentDirectory(accountDirectory, organizationId, agent.id, agent.directoryName);
  const definition: HarnessDefinition = harnessDefinitions[agent.harness];
  const workspace = command.workspace
    ? yield* resolveWorkspaceDirectory(accountDirectory, command.workspace)
    : undefined;
  yield* prepareAgentInstructions(
    folder,
    keeper ? { ...agent, instructions: "", managedSkills: [] } : agent,
    {
      replaceInstructions: true,
      resetInstructions: keeper,
      log: options.log,
      managedFolder: { accountDirectory, organizationId, keeper },
    },
  );
  const prefix =
    workspace && !definition.managedEnvironment
      ? `${command.prefix}\n${yield* nativeCall(() => readFile(join(folder, definition.instructions), "utf8"))}`
      : command.prefix;
  const tools = agent.tools?.[kind];
  const lease = tools
    ? options.issueLease?.({
        ...scope,
        agentId: agent.id,
        agentName: agent.name,
        organizationName: agent.organizationName,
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
  const diagnostics: AcpDiagnosticFields = {
    ...scope,
    agentId: agent.id,
    harness: agent.harness,
    turnId: null,
    generation: null,
  };
  const log = diagnosticLog(options.log, diagnostics);
  log("harness.session.opening", { level: "info", resume: !!nativeSessionId });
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
      executionProbe: executionProbe && {
        command: executionProbe.command,
        cwd: executionProbe.cwd,
        observe: (match, eventScope) => {
          const turn = eventScope === "turn" ? live?.turn : undefined;
          if (!turn) return;
          executionProbe.observe({
            ...match,
            sessionId,
            turnId: turn.turnId,
            generation: turn.generation,
          });
        },
      },
      mcpServers,
      emit: (body, eventScope = "turn") =>
        options.emit(scope, body, eventScope === "turn" ? live?.turn : undefined),
    };
    let disposition: HarnessSessionRef["disposition"] = nativeSessionId ? "resumed" : "created";
    const adapter = yield* options.connect(agent.harness, context, prefix, nativeSessionId).pipe(
      Effect.catch((failure) => {
        const error = unwrapNativeError(failure);
        if (
          !nativeSessionId ||
          (error instanceof HarnessError && error.code === "native-database-locked")
        )
          return Effect.fail(failure);
        log("harness.session.resume-failed", {
          level: "warn",
          ...diagnosticError(error),
          nativeSessionId,
        });
        if (command.replayFrom) return Effect.fail(failure);
        if (command.requireResume)
          return Effect.fail(
            new HarnessError("resume-failed", "The native session could not be resumed.", {
              cause: error,
            }),
          );
        if (!isMissingSession(error, nativeSessionId)) return Effect.fail(failure);
        log("harness.session.resume-fallback", { level: "warn", reason: "session-not-found" });
        disposition = "fallback";
        return options.connect(agent.harness, context, prefix);
      }),
    );
    const ref: HarnessSessionRef = {
      id: sessionId,
      organizationId,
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
