import { HarnessError } from "../../errors.ts";
import { NativeLifecycleError, nativeCall } from "../../native.ts";
import { type AcpAuthMethod } from "../api.ts";
import { authSnapshot, requestUrl } from "../auth/auth.ts";
import { SessionCancellation } from "../cancellation.ts";
import { peerCapabilitiesV1 } from "../capabilities.ts";
import { SessionChildren } from "../children.ts";
import type {
  AcpDriverConnection,
  AcpDriverHandlers,
  AcpInitializeOutcome,
  AcpPromptResult,
  AcpSessionSetup,
  AcpTransport,
  ProtocolDriver,
} from "../driver.ts";
import { ChildProgress } from "../events.ts";
import { native, requestError, unsupportedVersion } from "../requests/request-errors.ts";
import { childUpdateV1, configOptionsV1, updateV1 } from "./events.ts";
import {
  openCodeChildCapability,
  openCodeChildMethod,
  openCodeChildProgress,
  openCodeChildUpdate,
  type OpenCodeChildUpdate,
} from "./opencode-children.ts";
import { elicitationRequestV1, permissionRequestV1 } from "./requests.ts";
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
  type NewSessionResponse,
  type PromptResponse,
  type SendRequestOptions,
  type SessionUpdate,
} from "@agentclientprotocol/sdk/unstable";
import { Effect } from "effect";
import { z } from "zod";

const terminalMethod = z.object({ type: z.literal("terminal") });
const steerMethod = "_session/steering";
const steerResponse = z.object({ outcome: z.string() });

/**
 * Advertised client capabilities, from dist/v1/unstable/schema/types.gen.d.ts:
 * elicitation.form (:5230), elicitation.url (:5237, only with a URL handler),
 * session.compaction (:4910), session.notices (:4924),
 * session.configOptions.boolean (:4981), auth.terminal (:5208), subagents (:4838, :5162).
 * No fs or terminal methods.
 * Notices are accepted and ignored: they are live hints, not part of a turn.
 */
const clientCapabilities: ClientCapabilities = {
  elicitation: { form: {} },
  session: { compaction: {}, notices: {}, configOptions: { boolean: {} } },
  auth: { terminal: true },
  subagents: {},
  // PlanCapabilities, dist/v1/unstable/schema/types.gen.d.ts:4844-4851.
  plan: {},
  // OpenCode v2.4.3 packages/cli/src/acp/capabilities.ts:11 requires this opt-in.
  _meta: { [openCodeChildCapability]: true },
};

const bounded = (signal: AbortSignal): SendRequestOptions => ({
  cancellationSignal: signal,
  stopWaitingOnCancel: true,
});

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

function setupV1(setup: AcpSessionSetup): NewSessionRequest {
  const request: NewSessionRequest = {
    cwd: setup.cwd,
    mcpServers: setup.mcpServers.map((server) => {
      switch (server.type) {
        case "http":
        case "sse":
          return { type: server.type, name: server.name, url: server.url, headers: server.headers };
        // McpServerAcp (dist/v1/unstable/schema/types.gen.d.ts:5517, :5609).
        case "acp":
          return { type: "acp", name: server.name, serverId: server.serverId };
        case "stdio":
          return { name: server.name, command: server.command, args: server.args, env: server.env };
      }
    }),
  };
  // NewSessionRequest (:5459), LoadSessionRequest (:5777) and ResumeSessionRequest (:6205)
  // in dist/v1/unstable/schema/types.gen.d.ts.
  if (setup.additionalDirectories?.length)
    request.additionalDirectories = setup.additionalDirectories;
  if (setup.systemPrompt)
    request.systemPrompt = {
      mode: "append",
      content: [{ type: "text", text: setup.systemPrompt }],
    };
  // InitialSessionConfigOption: dist/v1/unstable/schema/types.gen.d.ts:5726.
  if (setup.configOptions)
    request.configOptions = setup.configOptions.map(({ id, value }) =>
      value.type === "boolean"
        ? { configId: id, type: "boolean", value: value.value }
        : { configId: id, value: value.value },
    );
  return request;
}

function promptResult(response: PromptResponse): AcpPromptResult {
  const result: AcpPromptResult = { stopReason: response.stopReason };
  const usage = response.usage;
  if (usage) {
    result.usage = {
      totalTokens: usage.totalTokens,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
    };
    if (usage.cachedReadTokens != null) result.usage.cachedInputTokens = usage.cachedReadTokens;
    if (usage.cachedWriteTokens != null) result.usage.cachedWriteTokens = usage.cachedWriteTokens;
    if (usage.thoughtTokens != null) result.usage.reasoningTokens = usage.thoughtTokens;
  }
  return result;
}

class Sessions {
  readonly associations = new SessionChildren();
  private readonly progress = new ChildProgress();
  readonly cancellation;
  private readonly entries = new Map<string, SessionTurnsV1>();
  private readonly children = new Map<string, Set<string>>();
  private readonly early = new Map<string, SessionUpdate[]>();
  private opening = 0;

  constructor(private readonly handlers: AcpDriverHandlers) {
    this.cancellation = new SessionCancellation(this.associations, (target) =>
      handlers.diagnostic?.("acp.cancel.failed", { level: "warn", ...target }),
    );
  }

  async create(send: () => Promise<NewSessionResponse>) {
    this.opening++;
    try {
      const created = await send();
      this.associations.open(created.sessionId);
      const early = this.early.get(created.sessionId) ?? [];
      this.early.delete(created.sessionId);
      for (const update of early) this.update(created.sessionId, update);
      return created;
    } finally {
      if (--this.opening === 0) this.early.clear();
    }
  }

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
      } else if (this.opening) {
        const early = this.early.get(sessionId) ?? [];
        early.push(update);
        this.early.set(sessionId, early);
      }
      return;
    }
    this.entries.get(sessionId)?.onUpdate(update);
    const reduced = updateV1(update);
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
    if (!children?.has(params.childSessionId)) return;
    const progress = openCodeChildProgress(params.update);
    if (progress) this.handlers.update(params.rootSessionId, progress);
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
  const call = <T>(run: (signal: AbortSignal) => Promise<T>) =>
    nativeCall((signal) => native(() => run(signal), connection.signal));
  void connection.closed.then(() =>
    sessions.failAll(new HarnessError("disconnected", "The ACP connection closed.")),
  );
  const driverConnection: AcpDriverConnection = {
    protocolVersion: 1,
    capabilities: peerCapabilitiesV1(initialized),
    authMethods: authMethodsV1(initialized.authMethods),
    closed: connection.closed,
    newSession: (setup, signal) =>
      call(async () => {
        const created = await sessions.create(() =>
          agent.request("session/new", setupV1(setup), bounded(signal)),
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
            { sessionId, ...setupV1(setup) },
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
            { sessionId, ...setupV1(setup) },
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
              .runPrompt(async (signal) =>
                promptResult(
                  await agent.request(
                    "session/prompt",
                    { sessionId, prompt: [{ type: "text", text }] },
                    bounded(signal),
                  ),
                ),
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
    // claude-agent-acp 0.109.0 dist/v1/steering.js:19-40 and acp-agent.js:1560: with
    // idleBehavior "promptRequired" an idle session returns promptRequired instead of
    // starting a detached turn.
    steer: (sessionId, text) =>
      call(async (signal) => {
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
    sessionStatus: (sessionId, signal) =>
      call(async () => {
        const snapshot = await agent.request("session/status", { sessionId }, bounded(signal));
        // Unknown residency is saved, not open (SDK types.gen.d.ts:2985).
        return { status: snapshot.status === "open" ? "open" : "saved" };
      }),
    provideMcpServer: (name, handler) => {
      const registration = mcp.registerServer(agent, { name, handler });
      return { declaration: registration.declaration, dispose: () => registration.dispose() };
    },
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
  // Serves servers registered through provideMcpServer; unknown serverIds fail with -33001
  // (dist/mcp/core.d.ts McpBindingErrorCode.serverUnavailable).
  const mcp = new McpOverAcpProvider();
  const app = client({ name: "substrate" })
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
    .onRequest("session/request_permission", ({ params, signal: request }) =>
      sessions.associations.request(permissionRequestV1(params), request, handlers),
    )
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
  return { type: "ready", connection: connectionV1(connection, initialized, mcp, sessions) };
}

export const v1Driver: ProtocolDriver = { version: 1, initialize };
