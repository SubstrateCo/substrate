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
import { writeAgentFiles } from "../agent-folder/config.ts";
import { prefixFilePath } from "../agent-folder/prefix-files.ts";
import { HarnessError, unsupported } from "../errors.ts";
import type { McpLease, McpLeaseOptions } from "../mcp/mcp.ts";
import type { SessionServers } from "../mcp/session-servers.ts";
import { agentDirectory, keeperDirectory, workspaceDirectory } from "../paths.ts";
import { harnessDefinitions, type HarnessDefinition } from "../registry.ts";
import type {
  ConnectNative,
  EmitHostEvent,
  HostClock,
  LiveSession,
  SessionLifecycle,
} from "./types.ts";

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
export async function openNativeSession(
  command: Extract<HarnessCommand, { type: "open" }>,
  agent: HarnessAgent,
  lifecycle: SessionLifecycle,
  options: OpenSessionOptions,
): Promise<LiveSession> {
  const { isolation } = command;
  const ambient = command.workspace !== undefined || command.mcpServers.length > 0;
  const resume = command.nativeSessionId !== undefined || command.requireResume;
  if (isolation !== undefined && (agent.harness !== "claude" || ambient || resume))
    unsupported("This session cannot provide an isolated native profile.");
  const keeper = folderKind(command.folder) === "keeper";
  const folder = keeper
    ? await keeperDirectory(options.accountDirectory, command.organizationId, agent.id)
    : await agentDirectory(options.accountDirectory, command.organizationId, agent.id);
  const definition: HarnessDefinition = harnessDefinitions[agent.harness];
  const workspace = command.workspace
    ? await workspaceDirectory(options.accountDirectory, command.workspace)
    : undefined;
  if (!isolation)
    await writeAgentFiles(
      folder,
      keeper ? { ...agent, instructions: "", managedSkills: [] } : agent,
      {
        replaceInstructions: true,
        resetInstructions: keeper,
      },
    );
  const prefix =
    (isolation && !keeper) || (workspace && !definition.managedEnvironment)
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
        isolation,
      })
    : undefined;
  lifecycle.lease = lease;
  lifecycle.routes = [];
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
  try {
    const mcpServers = await options.servers.resolve(command, lifecycle.routes, (body) =>
      options.emit(scope, body),
    );
    if (lifecycle.state === "closing") releaseSessionResources(lifecycle);
    const context: AdapterContext = {
      isolation,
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
    try {
      adapter = await options.connect(agent.harness, context, prefix, command.nativeSessionId);
    } catch (error) {
      if (!command.nativeSessionId) throw error;
      log("harness.session.resume-failed", {
        level: "warn",
        ...diagnosticError(error),
        nativeSessionId: command.nativeSessionId,
      });
      if (command.requireResume)
        throw new HarnessError("resume-failed", "The native session could not be resumed.", {
          cause: error,
        });
      if (!isMissingSession(error, command.nativeSessionId)) throw error;
      log("harness.session.resume-fallback", { level: "warn", reason: "session-not-found" });
      adapter = await options.connect(agent.harness, context, prefix);
      resumed = false;
    }
    if (isolation && (adapter.isolation !== isolation || !adapter.capabilities.noAskProfile)) {
      await adapter.disconnect();
      unsupported("The adapter did not establish the requested isolation.");
    }
    const ref: HarnessSessionRef = {
      id: command.sessionId,
      organizationId: command.organizationId,
      agentId: agent.id,
      harness: agent.harness,
      nativeSessionId: adapter.nativeSessionId,
      folder: command.folder,
      capabilities: { ...adapter.capabilities },
      isolation: adapter.isolation,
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
  } catch (error) {
    log("harness.session.open-failed", { level: "error", ...diagnosticError(error) });
    releaseSessionResources(lifecycle);
    throw error;
  }
}
