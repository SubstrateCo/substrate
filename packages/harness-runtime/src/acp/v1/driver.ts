import { HarnessError } from "../../errors.ts";
import { NativeLifecycleError, nativeCall } from "../../native.ts";
import { type AcpAuthMethod } from "../api.ts";
import { authSnapshot, requestUrl } from "../auth/auth.ts";
import { antigravityPromptAppend, peerCapabilitiesV1 } from "../capabilities.ts";
import { bounded, DriverSessions, sessionParameters } from "../driver-sessions.ts";
import type {
  AcpDriverConnection,
  AcpDriverHandlers,
  AcpInitializeOutcome,
  AcpSessionSetup,
  AcpTransport,
  ProtocolDriver,
} from "../driver.ts";
import { promptResult } from "../events.ts";
import { quotaSnapshot } from "../quota.ts";
import { permissionRequest } from "../requests/permission-request.ts";
import { native, requestError, unsupportedVersion } from "../requests/request-errors.ts";
import { antigravityChildSessionId } from "./antigravity-children.ts";
import { antigravityForwardedChildV1, childUpdateV1, configOptionsV1, updateV1 } from "./events.ts";
import {
  openCodeChildCapability,
  openCodeChildMethod,
  openCodeChildProgress,
  openCodeChildUpdate,
  type OpenCodeChildUpdate,
} from "./opencode-children.ts";
import { elicitationRequestV1 } from "./requests.ts";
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
  type NewSessionRequest,
  type SessionUpdate,
} from "@agentclientprotocol/sdk/unstable";
import { Effect } from "effect";
import { z } from "zod";

const terminalMethod = z.object({ type: z.literal("terminal") });
const steerMethod = "_session/steering";
const steerResponse = z.object({ outcome: z.string() });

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

function setupV1(setup: AcpSessionSetup, antigravityAppend: boolean): NewSessionRequest {
  const request: NewSessionRequest = {
    ...sessionParameters(setup),
    // Only v1 stdio declarations omit the transport tag.
    mcpServers: setup.mcpServers.map((server) =>
      server.type === "stdio"
        ? { name: server.name, command: server.command, args: server.args, env: server.env }
        : server,
    ),
  };
  if (antigravityAppend && setup.systemPrompt) {
    delete request.systemPrompt;
    request._meta = { antigravity: { systemPrompt: { append: setup.systemPrompt } } };
  }
  // InitialSessionConfigOption: dist/v1/unstable/schema/types.gen.d.ts:5726.
  if (setup.configOptions)
    request.configOptions = setup.configOptions.map(({ id, value }) =>
      value.type === "boolean"
        ? { configId: id, type: "boolean", value: value.value }
        : { configId: id, value: value.value },
    );
  return request;
}

class Sessions extends DriverSessions<SessionUpdate> {
  antigravity = false;
  private readonly entries = new Map<string, SessionTurnsV1>();
  private readonly children = new Map<string, Set<string>>();

  get(sessionId: string) {
    let turns = this.entries.get(sessionId);
    if (!turns) {
      turns = new SessionTurnsV1((event, fields) =>
        this.handlers.diagnostic?.(event, { ...fields, nativeSessionId: sessionId }),
      );
      this.entries.set(sessionId, turns);
    }
    return turns;
  }

  drop(sessionId: string, error: Error) {
    this.cancellation.drop(sessionId);
    this.associations.drop(sessionId);
    this.entries.get(sessionId)?.fail(error);
    this.entries.delete(sessionId);
    this.children.delete(sessionId);
  }

  update(sessionId: string, update: SessionUpdate) {
    if (update.sessionUpdate === "subagent_update") {
      const root = this.associations.associate(sessionId, update.sessionId);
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
        this.entries.get(root)?.onUpdate(update);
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
    this.entries.get(sessionId)?.onUpdate(update);
    const child = this.antigravity && antigravityForwardedChildV1(sessionId, update);
    const reduced = child
      ? this.progress.update(child.sessionId, child.progress)
      : updateV1(update);
    if (reduced) this.handlers.update(sessionId, reduced);
  }

  childUpdate(params: OpenCodeChildUpdate) {
    const turns = this.entries.get(params.rootSessionId);
    if (!turns || params.childSessionId === params.rootSessionId) return;
    let children = this.children.get(params.rootSessionId);
    if (
      params.parentSessionId === params.childSessionId ||
      (params.parentSessionId !== params.rootSessionId && !children?.has(params.parentSessionId))
    )
      return;
    if (params.type === "status") {
      if (params.status === "created" || params.status === "running") {
        if (!children) {
          children = new Set();
          this.children.set(params.rootSessionId, children);
        }
        children.add(params.childSessionId);
        turns.onSubagent(params.childSessionId, "running");
      } else if (children?.has(params.childSessionId))
        turns.onSubagent(params.childSessionId, "idle");
      return;
    }
    if (!children?.has(params.childSessionId) || !params.update) return;
    this.handlers.update(params.rootSessionId, openCodeChildProgress(params.update));
  }

  failAll(error: Error) {
    this.cancellation.clear();
    this.associations.clear();
    for (const turns of this.entries.values()) turns.fail(error);
  }
}

function connectionV1(
  connection: ClientConnection,
  initialized: InitializeResponse,
  mcp: McpOverAcpProvider,
  sessions: Sessions,
): AcpDriverConnection {
  const agent = connection.agent;
  const capabilities = peerCapabilitiesV1(initialized);
  const steersWithPrompt = capabilities.steering === "native";
  sessions.antigravity = initialized.agentInfo?.name === "Antigravity ACP Server";
  const sendPrompt = async (sessionId: string, text: string, signal: AbortSignal) =>
    promptResult(
      await agent.request(
        "session/prompt",
        { sessionId, prompt: [{ type: "text", text }] },
        bounded(signal),
      ),
    );
  const antigravityAppend = antigravityPromptAppend(initialized);
  const call = <T>(run: (signal: AbortSignal) => Promise<T>) =>
    nativeCall((signal) => native(() => run(signal), connection.signal));
  void connection.closed.then(() =>
    sessions.failAll(new HarnessError("disconnected", "The ACP connection closed.")),
  );
  const driverConnection: AcpDriverConnection = {
    protocolVersion: 1,
    capabilities,
    authMethods: authMethodsV1(initialized.authMethods),
    closed: connection.closed,
    newSession: (setup, signal) =>
      call(async () => {
        const created = await sessions.create(() =>
          agent.request("session/new", setupV1(setup, antigravityAppend), bounded(signal)),
        );
        return {
          sessionId: created.sessionId,
          configOptions: configOptionsV1(created.configOptions),
        };
      }),
    loadSession: (sessionId, setup, signal) =>
      call(async () => {
        const loaded = await sessions.create(async () => ({
          ...(await agent.request(
            "session/load",
            { sessionId, ...setupV1(setup, antigravityAppend) },
            bounded(signal),
          )),
          sessionId,
        }));
        return { sessionId, configOptions: configOptionsV1(loaded.configOptions) };
      }),
    resumeSession: (sessionId, setup, signal) =>
      call(async () => {
        const resumed = await sessions.create(async () => ({
          ...(await agent.request(
            "session/resume",
            { sessionId, ...setupV1(setup, antigravityAppend) },
            bounded(signal),
          )),
          sessionId,
        }));
        return { sessionId, configOptions: configOptionsV1(resumed.configOptions) };
      }),
    closeSession: (sessionId, signal) =>
      call(async () => {
        sessions.drop(sessionId, new HarnessError("disconnected", "The ACP session closed."));
        await agent.request("session/close", { sessionId }, bounded(signal));
      }),
    setSessionTitle: (sessionId, title, signal) =>
      call(async () => {
        await agent.request("session/set_title", { sessionId, title }, bounded(signal));
      }),
    deleteSession: (sessionId, signal) =>
      call(async () => {
        sessions.drop(sessionId, new HarnessError("disconnected", "The ACP session was deleted."));
        await agent.request("session/delete", { sessionId }, bounded(signal));
      }),
    sessionOptions: (cwd, signal) =>
      call(async () => {
        const options = await agent.request("session/options", { cwd }, bounded(signal));
        return configOptionsV1(options.configOptions);
      }),
    setConfigOption: (sessionId, configId, value, signal) =>
      call(async () => {
        const updated = await agent.request(
          "session/set_config_option",
          value.type === "boolean"
            ? { sessionId, configId, type: "boolean", value: value.value }
            : { sessionId, configId, value: value.value },
          bounded(signal),
        );
        return configOptionsV1(updated.configOptions);
      }),
    prompt: (sessionId, text) =>
      Effect.suspend(() =>
        sessions.associations.run(
          sessionId,
          Effect.suspend(() => {
            sessions.cancellation.start(sessionId);
            return sessions
              .get(sessionId)
              .runPrompt(
                (signal) => sendPrompt(sessionId, text, signal),
                steersWithPrompt,
                sessions.antigravity ? sessionId : undefined,
              );
          }),
        ),
      ).pipe(
        Effect.mapError(
          (error) =>
            new NativeLifecycleError({ cause: requestError(error, undefined, connection.signal) }),
        ),
      ),
    cancel: (sessionId) =>
      call(async () => {
        sessions.get(sessionId).beginCancel();
        const delegated = sessions.cancellation.interrupt(sessionId, (target) =>
          agent.notify("session/cancel", { sessionId: target.sessionId }),
        );
        try {
          await Promise.all([agent.notify("session/cancel", { sessionId }), delegated]);
        } finally {
          sessions.get(sessionId).cancel();
        }
      }),
    cancellable: (sessionId) => sessions.cancellation.cancellable(sessionId),
    cancelWork: (sessionId, target) =>
      call(() =>
        sessions.cancellation.cancel(sessionId, target, (child) =>
          agent.notify("session/cancel", { sessionId: child.sessionId }),
        ),
      ),
    // claude-agent-acp 0.117.1 dist/v1/acp-agent.js:1970-1973: with
    // idleBehavior "promptRequired" an idle session returns promptRequired instead of
    // starting a detached turn.
    steer: (sessionId, text, submissionId) =>
      steersWithPrompt
        ? sessions
            .get(sessionId)
            .steer(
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
    authStatus: (signal) =>
      call(async () => {
        const status = await agent.request("auth/status", {}, bounded(signal));
        return authSnapshot(status);
      }),
    quotaStatus: (signal) =>
      call(async () => quotaSnapshot(await agent.request("quota/status", {}, bounded(signal)))),
    sessionStatus: (sessionId, signal) =>
      call(async () => {
        const snapshot = await agent.request("session/status", { sessionId }, bounded(signal));
        // Unknown residency is saved, not open (SDK types.gen.d.ts:2985).
        return { status: snapshot.status === "open" ? "open" : "saved" };
      }),
    provideMcpServer: (name, handler) => mcp.registerServer(agent, { name, handler }),
    close: (error) => connection.close(error),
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
  const app = client({ name: "substrate" })
    .onNotification("quota/status_update", ({ params }) => {
      if (quotaSupported) handlers.quotaStatus?.(quotaSnapshot(params));
    })
    .onNotification("auth/status_update", ({ params }) =>
      handlers.authStatus?.(authSnapshot(params)),
    )
    .onNotification("elicitation/complete", ({ params }) =>
      handlers.urlComplete?.(params.elicitationId),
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
      if (sessions.antigravity) {
        // A forwarded tool ID identifies progress, but cannot grant a child access.
        const child = antigravityChildSessionId(params.sessionId, params.toolCall.toolCallId);
        if (
          child &&
          sessions.associations.root(child) !== sessions.associations.root(params.sessionId)
        )
          return permission.deny();
      }
      return sessions.associations.request(permission, request, handlers);
    })
    .onRequest("elicitation/create", ({ params, signal: request }) =>
      params.mode === "form"
        ? sessions.associations.request(elicitationRequestV1(params), request, handlers)
        : requestUrl(params, request, handlers),
    );
  const connection = app.connect(ndJsonStream(transport.output, transport.input));
  let initialized: InitializeResponse;
  try {
    initialized = await connection.agent.request(
      "initialize",
      {
        protocolVersion: PROTOCOL_VERSION,
        clientCapabilities: handlers.urlRequest
          ? { ...clientCapabilities, elicitation: { ...clientCapabilities.elicitation, url: {} } }
          : clientCapabilities,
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
  return { type: "ready", connection: connectionV1(connection, initialized, mcp, sessions) };
}

export const v1Driver: ProtocolDriver = { version: 1, initialize };
