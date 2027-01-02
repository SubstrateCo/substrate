import {
  openCodeChildCapability,
  openCodeChildMethod,
  openCodeChildProgress,
  openCodeChildUpdate,
  type OpenCodeChildUpdate,
} from "../../adapters/opencode/children.ts";
import { HarnessError } from "../../errors.ts";
import { type AcpAuthMethod } from "../api.ts";
import { requestUrl } from "../auth/auth.ts";
import { peerCapabilitiesV1 } from "../capabilities.ts";
import type { AcpDiagnosticLog } from "../connection/diagnostics.ts";
import {
  bounded,
  capabilitiesWithUrl,
  DriverSessions,
  sessionParameters,
} from "../driver-sessions.ts";
import type {
  AcpDriverConnection,
  AcpDriverHandlers,
  AcpInitializeOutcome,
  AcpSessionSetup,
  AcpTransport,
  ProtocolDriver,
} from "../driver.ts";
import { promptResult } from "../events.ts";
import { elicitationRequest } from "../requests/elicitation-request.ts";
import { permissionRequest } from "../requests/permission-request.ts";
import { native, unsupportedVersion } from "../requests/request-errors.ts";
import {
  driverCall,
  registerCommonNotifications,
  sessionOperations,
} from "../session-operations.ts";
import { childUpdateV1, configOptionsV1, updateV1 } from "./events.ts";
import { peerStrategyV1, standardPeerV1 } from "./peer-strategy.ts";
import { SessionTurnsV1 } from "./turns.ts";
import {
  client,
  McpOverAcpProvider,
  ndJsonStream,
  PROTOCOL_VERSION,
  type AuthMethod,
  type ClientCapabilities,
  type ClientConnection,
  type InitializeResponse,
  type InitialSessionConfigOption,
  type NewSessionRequest,
  type SessionUpdate,
} from "@agentclientprotocol/sdk/unstable";
import { z } from "zod";

const terminalMethod = z.object({ type: z.literal("terminal") });
const steerMethod = "_session/steering";
const steerResponse = z.object({ outcome: z.string() });
// ElicitationContentValue (dist/v1/unstable/schema/types.gen.d.ts:6632).
const elicitationValue = z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]);

/**
 * Advertised client capabilities, from dist/v1/unstable/schema/types.gen.d.ts:
 * elicitation.form (:5544), elicitation.url (:5551, only with a URL handler),
 * session.compaction (:5201), session.notices (:5215),
 * session.configOptions.boolean (:5285), auth.terminal (:5522), subagents (:5135).
 * No fs or terminal methods.
 * Notices are accepted and ignored: they are live hints, not part of a turn.
 */
const clientCapabilities: ClientCapabilities = {
  elicitation: { form: {} },
  session: { compaction: {}, notices: {}, configOptions: { boolean: {} } },
  auth: { terminal: true },
  subagents: {},
  // PlanCapabilities, dist/v1/unstable/schema/types.gen.d.ts:5495.
  plan: {},
  // OpenCode v2.4.3 packages/cli/src/acp/capabilities.ts:11 requires this opt-in.
  _meta: { [openCodeChildCapability]: true },
};

function authMethodsV1(methods: AuthMethod[] | undefined): AcpAuthMethod[] {
  return (methods ?? []).map((method) => {
    const mapped: AcpAuthMethod = { id: method.id, name: method.name, type: "agent" };
    if (method.description) mapped.description = method.description;
    // A method without type is an agent method (AuthMethod, types.gen.d.ts:2128-2136).
    if ("type" in method && terminalMethod.safeParse(method).success) {
      mapped.type = "terminal";
      if (method.args) mapped.args = method.args;
      if (method.env) mapped.env = method.env;
    }
    return mapped;
  });
}

function configValueV1({
  id: configId,
  value,
}: NonNullable<AcpSessionSetup["configOptions"]>[number]): InitialSessionConfigOption {
  return value.type === "boolean"
    ? { configId, type: "boolean", value: value.value }
    : { configId, value: value.value };
}

function setupV1(setup: AcpSessionSetup, promptAppendExtension: boolean): NewSessionRequest {
  const request: NewSessionRequest = {
    ...sessionParameters(setup),
    // Only v1 stdio declarations omit the transport tag.
    mcpServers: setup.mcpServers.map((server) =>
      server.type === "stdio"
        ? { name: server.name, command: server.command, args: server.args, env: server.env }
        : server,
    ),
  };
  if (promptAppendExtension && setup.systemPrompt) {
    delete request.systemPrompt;
    request._meta = { antigravity: { systemPrompt: { append: setup.systemPrompt } } };
  }
  // InitialSessionConfigOption: dist/v1/unstable/schema/types.gen.d.ts:5726.
  if (setup.configOptions) request.configOptions = setup.configOptions.map(configValueV1);
  return request;
}

class Sessions extends DriverSessions<
  SessionUpdate,
  { turns: SessionTurnsV1; children: Set<string> }
> {
  peer = standardPeerV1;

  protected makeEntry(log: AcpDiagnosticLog) {
    return { turns: new SessionTurnsV1(log), children: new Set<string>() };
  }

  update(sessionId: string, update: SessionUpdate) {
    if (update.sessionUpdate === "subagent_update") {
      const root = this.associate(sessionId, update.sessionId, update);
      if (root) {
        let active: boolean | undefined;
        const state = update.state?.state;
        if (state === "running" || state === "requires_action") active = true;
        else if (state === "idle") active = false;
        // v1 SubagentUpdate capabilities are replacement patches (types.gen.d.ts:4544-4562).
        this.cancellation.update(
          { type: "subagent", sessionId: update.sessionId },
          update.capabilities,
          active,
        );
        this.entries.get(root)?.turns.onUpdate(update);
        this.handlers.update(root, this.progress.association(update));
      }
      return;
    }
    if (!this.associations.isRoot(sessionId)) {
      const root = this.associations.root(sessionId);
      if (root) {
        const progress = this.progress.update(sessionId, childUpdateV1(update));
        if (progress) this.handlers.update(root, progress);
      } else this.buffer(sessionId, update);
      return;
    }
    this.entries.get(sessionId)?.turns.onUpdate(update);
    const child = this.peer.forwardedChild?.(sessionId, update);
    const reduced = child
      ? this.progress.update(child.sessionId, child.progress)
      : updateV1(update);
    if (reduced) this.handlers.update(sessionId, reduced);
  }

  childUpdate(params: OpenCodeChildUpdate) {
    const entry = this.entries.get(params.rootSessionId);
    if (!entry || params.childSessionId === params.rootSessionId) return;
    const { turns, children } = entry;
    if (
      params.parentSessionId === params.childSessionId ||
      (params.parentSessionId !== params.rootSessionId && !children.has(params.parentSessionId))
    )
      return;
    if (params.type === "status") {
      if (params.status === "created" || params.status === "running") {
        children.add(params.childSessionId);
        turns.onSubagent(params.childSessionId, "running");
      } else if (children.has(params.childSessionId))
        turns.onSubagent(params.childSessionId, "idle");
      return;
    }
    if (!children.has(params.childSessionId) || !params.update) return;
    this.handlers.update(params.rootSessionId, openCodeChildProgress(params.update));
  }
}

function connectionV1(
  connection: ClientConnection,
  initialized: InitializeResponse,
  mcp: McpOverAcpProvider,
  sessions: Sessions,
): AcpDriverConnection {
  const agent = connection.agent;
  const capabilities = peerCapabilitiesV1(initialized, sessions.peer);
  const steersWithPrompt = capabilities.steering === "native";
  const sendPrompt = async (sessionId: string, text: string, signal: AbortSignal) =>
    promptResult(
      await agent.request(
        "session/prompt",
        { sessionId, prompt: [{ type: "text", text }] },
        bounded(signal),
      ),
    );
  const promptAppendExtension = sessions.peer.promptAppendExtension;
  const call = driverCall(connection.signal);
  const restoreSession = (
    method: "session/load" | "session/resume",
    sessionId: string,
    setup: AcpSessionSetup,
    signal: AbortSignal,
  ) =>
    call(async () => {
      const request = setupV1(setup, promptAppendExtension);
      // agy 1.5.30/1.6.0 retain the creation append on load; resending stacks it
      // (robbin/paseo-antigravity v0.13.0 validation; getpaseo/paseo#15582).
      if (
        method === "session/load" &&
        initialized.agentInfo?.name === "Antigravity ACP Server" &&
        promptAppendExtension
      )
        delete request._meta;
      const restored = await sessions.create(async () => ({
        ...(await agent.request(method, { sessionId, ...request }, bounded(signal))),
        sessionId,
      }));
      return { sessionId, configOptions: configOptionsV1(restored.configOptions) };
    });
  const driverConnection: AcpDriverConnection = {
    protocolVersion: 1,
    capabilities,
    authMethods: authMethodsV1(initialized.authMethods),
    ...sessionOperations(connection, agent, sessions, call, configOptionsV1, (target) =>
      agent.notify("session/cancel", { sessionId: target.sessionId }),
    ),
    newSession: (setup, signal) =>
      call(async () => {
        const created = await sessions.create(() =>
          agent.request("session/new", setupV1(setup, promptAppendExtension), bounded(signal)),
        );
        return {
          sessionId: created.sessionId,
          configOptions: configOptionsV1(created.configOptions),
        };
      }),
    loadSession: (sessionId, setup, signal) =>
      restoreSession("session/load", sessionId, setup, signal),
    resumeSession: (sessionId, setup, signal) =>
      restoreSession("session/resume", sessionId, setup, signal),
    setConfigOption: (sessionId, configId, value, signal) =>
      call(async () => {
        const updated = await agent.request(
          "session/set_config_option",
          { sessionId, ...configValueV1({ id: configId, value }) },
          bounded(signal),
        );
        return configOptionsV1(updated.configOptions);
      }),
    prompt: (sessionId, text, _submissionId, awaitFollowUp) =>
      sessions.run(sessionId, connection.signal, ({ turns }) =>
        turns.runPrompt(
          (signal) => sendPrompt(sessionId, text, signal),
          steersWithPrompt,
          () => sessions.peer.createChildWork?.(sessionId),
          awaitFollowUp,
        ),
      ),
    // claude-agent-acp 0.117.1 dist/v1/acp-agent.js:1970-1973: with
    // idleBehavior "promptRequired" an idle session returns promptRequired instead of
    // starting a detached turn.
    steer: (sessionId, text, submissionId) =>
      steersWithPrompt
        ? sessions
            .get(sessionId)
            .turns.steer(
              (signal) => native(() => sendPrompt(sessionId, text, signal), connection.signal),
              submissionId,
            )
        : call(async (signal) => {
            const response = steerResponse.safeParse(
              await agent.request(
                steerMethod,
                {
                  sessionId,
                  prompt: [{ type: "text", text }],
                  _meta: { steering: { idleBehavior: "promptRequired" } },
                },
                bounded(signal),
              ),
            );
            if (!response.success)
              throw new HarnessError("invalid-protocol", "Steering returned no outcome.");
            return response.data.outcome;
          }),
    authenticate: (methodId, signal) =>
      call(async () => {
        await agent.request("authenticate", { methodId }, bounded(signal));
      }),
    logout: (signal) =>
      call(async () => {
        await agent.request("logout", {}, bounded(signal));
      }),
    sessionStatus: (sessionId, signal) =>
      call(async () => {
        const snapshot = await agent.request("session/status", { sessionId }, bounded(signal));
        // Unknown residency is saved, not open (SDK types.gen.d.ts:2985).
        return { status: snapshot.status === "open" ? "open" : "saved" };
      }),
    provideMcpServer: (name, handler) => mcp.registerServer(agent, { name, handler }),
  };
  if (initialized.agentInfo)
    return {
      ...driverConnection,
      agentInfo: { name: initialized.agentInfo.name, version: initialized.agentInfo.version },
    };
  return driverConnection;
}

async function initialize(
  transport: AcpTransport,
  handlers: AcpDriverHandlers,
  signal: AbortSignal,
): Promise<AcpInitializeOutcome> {
  const sessions = new Sessions(handlers);
  let childUpdates = false;
  let quotaSupported = false;
  // Serves servers registered through provideMcpServer.
  const mcp = new McpOverAcpProvider();
  const app = registerCommonNotifications(
    client({ name: "substrate" }),
    handlers,
    () => quotaSupported,
  )
    .onRequest("mcp/message", mcp.handleRequest)
    .onNotification(openCodeChildMethod, openCodeChildUpdate, ({ params }) => {
      if (childUpdates) sessions.childUpdate(params);
    })
    .onNotification("session/update", ({ params }) => {
      sessions.update(params.sessionId, params.update);
    })
    .onRequest("session/request_permission", ({ params, signal: request }) => {
      const permission = permissionRequest(params);
      // A forwarded tool ID identifies progress, but cannot grant a child access.
      const child = sessions.peer.permissionChild?.(params.sessionId, params.toolCall.toolCallId);
      if (
        child &&
        sessions.associations.root(child) !== sessions.associations.root(params.sessionId)
      )
        return permission.deny();
      return sessions.associations.request(permission, request, handlers);
    })
    .onRequest("elicitation/create", ({ params, signal: request }) =>
      params.mode === "form"
        ? sessions.associations.request(
            elicitationRequest(params, elicitationValue),
            request,
            handlers,
          )
        : requestUrl(params, request, handlers),
    );
  const connection = app.connect(ndJsonStream(transport.output, transport.input));
  let initialized: InitializeResponse;
  try {
    initialized = await connection.agent.request(
      "initialize",
      {
        protocolVersion: PROTOCOL_VERSION,
        clientCapabilities: capabilitiesWithUrl(clientCapabilities, handlers),
        clientInfo: { name: "substrate", version: "1.0.0" },
      },
      bounded(signal),
    );
  } catch (error) {
    connection.close();
    const rejected = unsupportedVersion.safeParse(error);
    if (rejected.success) return { type: "retry", versions: rejected.data.data.supported };
    return native(() => Promise.reject(error));
  }
  if (initialized.protocolVersion !== PROTOCOL_VERSION) {
    connection.close();
    return { type: "retry", versions: [initialized.protocolVersion] };
  }
  childUpdates = initialized.agentCapabilities?._meta?.[openCodeChildCapability] === true;
  quotaSupported = initialized.agentCapabilities?.quota != null;
  sessions.peer = peerStrategyV1(initialized);
  return { type: "ready", connection: connectionV1(connection, initialized, mcp, sessions) };
}

export const v1Driver: ProtocolDriver = { version: 1, initialize };
