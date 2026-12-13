import type {
  HarnessCancellationTarget,
  HarnessSessionBackgroundWork,
  HarnessSessionState,
  HarnessSessionStatus,
} from "@substrate/contracts/harness-runtime";

import { HarnessError } from "../../errors.ts";
import { NativeLifecycleError, nativeCall } from "../../native.ts";
import { type AcpAuthMethod } from "../api.ts";
import { authSnapshot, requestUrl } from "../auth/auth.ts";
import { SessionCancellation } from "../cancellation.ts";
import { peerCapabilitiesV2 } from "../capabilities.ts";
import { SessionChildren } from "../children.ts";
import type {
  AcpDriverConnection,
  AcpDriverHandlers,
  AcpClientRequest,
  AcpInitializeOutcome,
  AcpSessionOpened,
  AcpSessionCursor,
  AcpSessionSetup,
  AcpTransport,
  ProtocolDriver,
} from "../driver.ts";
import { ChildProgress } from "../events.ts";
import { requestError, native, unsupportedVersion } from "../requests/request-errors.ts";
import { childUpdateV2, commandNamesV2, configOptionsV2, SessionUpdatesV2 } from "./events.ts";
import { elicitationRequestV2, permissionRequestV2 } from "./requests.ts";
import { SessionTurns } from "./turns.ts";
import {
  AuthMethod,
  client,
  McpOverAcpProvider,
  ndJsonStream,
  PROTOCOL_VERSION,
  SessionUpdate,
  StateUpdate,
  BackgroundWork,
  type AnyMessage,
  type AvailableCommand,
  type ClientCapabilities,
  type ClientConnection,
  type InitializeResponse,
  type NewSessionRequest,
  type NewSessionResponse,
  type PromptRequest,
  type ResumeSessionRequest,
  type SendRequestOptions,
  type SessionConfigOption,
  type CursorUpdate,
} from "@agentclientprotocol/sdk/experimental/v2/unstable";
import { Effect } from "effect";
import { createHash } from "node:crypto";
import { z } from "zod";

const initializeResult = z.object({
  id: z.union([z.string(), z.number()]),
  result: z.object({ protocolVersion: z.int() }),
});

/**
 * Advertised client capabilities, from dist/v2/unstable/schema/types.gen.d.ts:
 * elicitation.form (:6087), elicitation.url (:6094, only with a URL handler), and
 * auth.terminal (:6046). v2 has no fs or terminal methods, and
 * compaction, notices and boolean config options need no client marker.
 */
const clientCapabilities: ClientCapabilities = {
  elicitation: { form: {} },
  auth: { terminal: {} },
};

const bounded = (signal: AbortSignal): SendRequestOptions => ({
  cancellationSignal: signal,
  stopWaitingOnCancel: true,
});

function childActivity(state: StateUpdate | null | undefined) {
  if (!state) return;
  if (StateUpdate.isRunning(state) || StateUpdate.isRequiresAction(state)) return true;
  if (StateUpdate.isIdle(state)) {
    if (state.background) return state.background.length > 0;
  } else if (StateUpdate.isUnknown(state) && state.background?.length) return true;
}

function authMethodsV2(methods: AuthMethod[] | undefined): AcpAuthMethod[] {
  const mapped: AcpAuthMethod[] = [];
  for (const method of methods ?? []) {
    let entry: AcpAuthMethod;
    if (AuthMethod.isAgent(method))
      entry = { id: method.methodId, name: method.name, type: "agent" };
    else if (AuthMethod.isTerminal(method)) {
      entry = { id: method.methodId, name: method.name, type: "terminal" };
      if (method.args) entry.args = method.args;
      // v2 env is a list; the last entry with a name wins (AuthMethodTerminal.env :2665).
      if (method.env)
        entry.env = Object.fromEntries(
          method.env.map((variable) => [variable.name, variable.value]),
        );
    } else continue;
    if (method.description) entry.description = method.description;
    mapped.push(entry);
  }
  return mapped;
}

function setupV2(setup: AcpSessionSetup): NewSessionRequest {
  const request: NewSessionRequest = {
    cwd: setup.cwd,
    // McpServer (types.gen.d.ts:6587): every variant carries type, stdio included.
    mcpServers: setup.mcpServers.map((server) => {
      switch (server.type) {
        case "http":
          return { type: "http", name: server.name, url: server.url, headers: server.headers };
        case "sse":
          throw new Error("ACP v2 has no SSE MCP transport.");
        case "acp":
          return { type: "acp", name: server.name, serverId: server.serverId };
        case "stdio":
          return {
            type: "stdio",
            name: server.name,
            command: server.command,
            args: server.args,
            env: server.env,
          };
      }
    }),
  };
  // NewSessionRequest (:6533) and ResumeSessionRequest (:7234) in
  // dist/v2/unstable/schema/types.gen.d.ts.
  if (setup.additionalDirectories?.length)
    request.additionalDirectories = setup.additionalDirectories;
  if (setup.systemPrompt)
    request.systemPrompt = {
      mode: "append",
      content: [{ type: "text", text: setup.systemPrompt }],
    };
  // InitialSessionConfigOption: dist/v2/unstable/schema/types.gen.d.ts:6792.
  if (setup.configOptions)
    request.configOptions = setup.configOptions.map(({ id, value }) =>
      value.type === "boolean"
        ? { configId: id, type: "boolean", value: value.value }
        : { configId: id, type: "id", value: value.value },
    );
  return request;
}

class Sessions {
  readonly associations = new SessionChildren();
  private readonly progress = new ChildProgress();
  readonly cancellation;
  private readonly entries = new Map<string, { updates: SessionUpdatesV2; turns: SessionTurns }>();
  private readonly nested = new Map<string, Set<string>>();
  private readonly early = new Map<string, SessionUpdate[]>();
  private readonly cursors = new Map<string, Map<string, AcpSessionCursor>>();
  private readonly replaying = new Set<string>();
  private opening = 0;

  constructor(private readonly handlers: AcpDriverHandlers) {
    this.cancellation = new SessionCancellation(this.associations, (target) =>
      handlers.diagnostic?.("acp.cancel.failed", { level: "warn", ...target }),
    );
  }

  async resume(sessionId: string, replay: boolean, send: () => Promise<NewSessionResponse>) {
    const active = this.associations.isRoot(sessionId);
    // The ID is known before resume, so process replay and its marker in wire order.
    this.associations.open(sessionId);
    if (replay) {
      this.cursors.delete(sessionId);
      this.handlers.update(sessionId, { type: "cursors.reset" });
      this.replaying.add(sessionId);
    }
    let resumed = false;
    try {
      const response = await send();
      resumed = true;
      return response;
    } finally {
      this.replaying.delete(sessionId);
      for (const child of this.replaying)
        if (this.associations.ownedRoot(child) === sessionId) this.replaying.delete(child);
      if (!active && !resumed) this.associations.drop(sessionId);
    }
  }

  request<R>(request: AcpClientRequest<R>, signal: AbortSignal): Promise<R> {
    if (request.sessionId && this.replaying.has(request.sessionId))
      return Promise.resolve(request.deny());
    return this.associations.request(request, signal, this.handlers);
  }

  private cursor(sessionId: string, update: CursorUpdate) {
    let cursors = this.cursors.get(sessionId);
    const previous = cursors?.get(update.cursorId);
    // CursorUpdate requires an anchor on first announcement; later anchors are immutable
    // (dist/v2/unstable/schema/types.gen.d.ts:5590-5591, :5615-5621).
    const anchor = previous?.anchor ?? update.anchor;
    if (!anchor) return;
    const capabilities =
      update.capabilities === undefined
        ? (previous?.capabilities ?? { fork: false })
        : { fork: update.capabilities?.fork != null };
    if (!cursors) {
      cursors = new Map<string, AcpSessionCursor>();
      this.cursors.set(sessionId, cursors);
    }
    const cursor: AcpSessionCursor = { cursorId: update.cursorId, anchor, capabilities };
    cursors.set(update.cursorId, cursor);
    this.handlers.update(sessionId, { type: "cursor", cursor });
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
    let entry = this.entries.get(sessionId);
    if (!entry) {
      const diagnostic: NonNullable<AcpDriverHandlers["diagnostic"]> = (event, fields) =>
        this.handlers.diagnostic?.(event, { ...fields, nativeSessionId: sessionId });
      const updates = new SessionUpdatesV2(diagnostic);
      entry = { updates, turns: new SessionTurns(() => updates.endTurn(), diagnostic) };
      this.entries.set(sessionId, entry);
    }
    return entry;
  }

  drop(sessionId: string, error: Error) {
    this.cancellation.drop(sessionId);
    this.cursors.delete(sessionId);
    this.replaying.delete(sessionId);
    this.associations.drop(sessionId);
    this.nested.delete(sessionId);
    this.entries.get(sessionId)?.turns.fail(error);
    this.entries.delete(sessionId);
  }

  failAll(error: Error) {
    this.cancellation.clear();
    this.cursors.clear();
    this.replaying.clear();
    this.associations.clear();
    this.nested.clear();
    for (const entry of this.entries.values()) entry.turns.fail(error);
  }

  run(sessionId: string, prompt: ReturnType<SessionTurns["runPrompt"]>) {
    return this.associations.run(
      sessionId,
      Effect.suspend(() => {
        this.cancellation.start(sessionId);
        return prompt;
      }).pipe(Effect.ensuring(Effect.sync(() => this.nested.delete(sessionId)))),
    );
  }

  private state(sessionId: string, update: StateUpdate): StateUpdate {
    if (!StateUpdate.isRunning(update) && !StateUpdate.isRequiresAction(update)) {
      if (!StateUpdate.isIdle(update) && !StateUpdate.isUnknown(update)) return update;
    }
    const nested = this.nested.get(sessionId);
    if (!update.background || !nested?.size) return update;
    const background = [...update.background];
    // A root snapshot can omit grandchildren whose immediate parents reported them.
    for (const child of nested)
      if (!background.some((item) => BackgroundWork.isSubagent(item) && item.sessionId === child))
        background.push({ type: "subagent", sessionId: child });
    return { ...update, background };
  }

  private childState(root: string, child: string, state: StateUpdate) {
    this.trackState(child, state);
    if (this.associations.isNested(child)) {
      let nested = this.nested.get(root);
      if (
        StateUpdate.isRunning(state) ||
        StateUpdate.isRequiresAction(state) ||
        (StateUpdate.isIdle(state) && state.background?.length)
      ) {
        if (!nested) {
          nested = new Set();
          this.nested.set(root, nested);
        }
        nested.add(child);
      } else if (StateUpdate.isIdle(state) && state.background?.length === 0) nested?.delete(child);
    }
    this.entries.get(root)?.turns.onSubagent({
      sessionId: child,
      state,
    });
  }

  private trackState(sessionId: string, state: StateUpdate) {
    if (!StateUpdate.isRunning(state) && !StateUpdate.isRequiresAction(state)) {
      if (!StateUpdate.isIdle(state) && !StateUpdate.isUnknown(state)) return;
    }
    if (!this.associations.isRoot(sessionId))
      this.cancellation.update({ type: "subagent", sessionId }, undefined, childActivity(state));
    if (!state.background) return;
    // Lists report activity, not ownership or cancellation capabilities (:3700, :3772).
    const listed: HarnessCancellationTarget[] = [];
    for (const item of state.background) {
      if (BackgroundWork.isToolCall(item))
        listed.push({ type: "tool_call", sessionId, toolCallId: item.toolCallId });
      else if (BackgroundWork.isTerminal(item))
        listed.push({ type: "terminal", sessionId, terminalId: item.terminalId });
      else if (
        BackgroundWork.isSubagent(item) &&
        this.associations.ownedRoot(item.sessionId) === this.associations.ownedRoot(sessionId)
      )
        this.cancellation.update({ type: "subagent", sessionId: item.sessionId }, undefined, true);
    }
    this.cancellation.snapshot(sessionId, listed);
  }

  update(sessionId: string, update: SessionUpdate) {
    if (SessionUpdate.isReplayComplete(update)) {
      this.replaying.delete(sessionId);
      return;
    }
    if (SessionUpdate.isSubagentUpdate(update)) {
      const root = this.associations.associate(sessionId, update.sessionId);
      if (root && !this.replaying.has(sessionId))
        this.handlers.update(root, this.progress.association(update));
      if (root && !this.replaying.has(sessionId))
        // Per-child controls and replacement patch semantics (:5637-5748).
        this.cancellation.update(
          { type: "subagent", sessionId: update.sessionId },
          update.capabilities,
          childActivity(update.state),
        );
      if (this.replaying.has(sessionId)) this.replaying.add(update.sessionId);
      else if (root && update.state)
        this.childState(root, update.sessionId, this.state(update.sessionId, update.state));
      return;
    }
    if (this.associations.ownedRoot(sessionId) && !this.replaying.has(sessionId)) {
      if (SessionUpdate.isToolCallUpdate(update)) {
        // Tool controls are per-call replacement patches (:174-204).
        this.cancellation.update(
          { type: "tool_call", sessionId, toolCallId: update.toolCallId },
          update.capabilities,
          update.status === undefined
            ? undefined
            : !["completed", "failed", "cancelled"].includes(update.status ?? "pending"),
        );
        if (["completed", "failed", "cancelled"].includes(update.status ?? ""))
          this.entries.get(sessionId)?.turns.onWorkFinished("tool_call", update.toolCallId);
      } else if (SessionUpdate.isTerminalUpdate(update)) {
        // Only a concrete exitStatus confirms completion (:4781-4797).
        this.cancellation.update(
          { type: "terminal", sessionId, terminalId: update.terminalId },
          update.capabilities,
          update.exitStatus === undefined ? undefined : update.exitStatus === null,
        );
        if (update.exitStatus)
          this.entries.get(sessionId)?.turns.onWorkFinished("terminal", update.terminalId);
      } else if (SessionUpdate.isStateUpdate(update)) this.trackState(sessionId, update);
    }
    if (!this.associations.isRoot(sessionId)) {
      const root = this.associations.root(sessionId);
      if (root && !this.replaying.has(sessionId) && SessionUpdate.isStateUpdate(update)) {
        this.childState(root, sessionId, this.state(sessionId, update));
        this.handlers.update(root, this.progress.association({ sessionId, state: update }));
      } else if (root && !this.replaying.has(sessionId)) {
        const progress = this.progress.update(sessionId, childUpdateV2(update));
        if (progress) this.handlers.update(root, progress);
      } else if (!root && this.opening) {
        const early = this.early.get(sessionId) ?? [];
        early.push(update);
        this.early.set(sessionId, early);
      }
      return;
    }
    const session = this.get(sessionId);
    if (SessionUpdate.isCursorUpdate(update)) {
      this.cursor(sessionId, update);
      return;
    }
    // Replay cursors are inclusive. Rebuild reducer state, but never re-emit history or
    // let historical receipts/state complete live turns. ReplayComplete (:5266-5276)
    // separates history from live synchronization, independently for each session.
    if (this.replaying.has(sessionId)) {
      session.updates.reduce(update);
      return;
    }
    if (SessionUpdate.isStateUpdate(update)) session.turns.onState(this.state(sessionId, update));
    else if (SessionUpdate.isUserMessage(update) || SessionUpdate.isUserMessageChunk(update))
      session.turns.onUserMessage(update.messageId);
    const reduced = session.updates.reduce(update);
    if (reduced) this.handlers.update(sessionId, reduced);
  }
}

function connectionV2(
  connection: ClientConnection,
  initialized: InitializeResponse,
  sessions: Sessions,
  handlers: AcpDriverHandlers,
  mcp: McpOverAcpProvider,
): AcpDriverConnection {
  const agent = connection.agent;
  const call = <T>(run: () => Promise<T>) => nativeCall(() => native(run, connection.signal));
  const cancelWork = async (target: HarnessCancellationTarget, signal: AbortSignal) => {
    switch (target.type) {
      case "subagent":
        return agent.notify("session/cancel", { sessionId: target.sessionId });
      case "tool_call":
        await agent.request(
          "tool_call/cancel",
          { sessionId: target.sessionId, toolCallId: target.toolCallId },
          bounded(signal),
        );
        return;
      case "terminal":
        await agent.request(
          "terminal/cancel",
          { sessionId: target.sessionId, terminalId: target.terminalId },
          bounded(signal),
        );
        return;
    }
  };
  const disconnected = () => new HarnessError("disconnected", "The ACP connection closed.");
  void connection.closed.then(() => sessions.failAll(disconnected()));
  /** A setup response replaces the command list the client holds (types.gen.d.ts:3039). */
  const opened = (
    sessionId: string,
    response: { configOptions?: SessionConfigOption[]; availableCommands?: AvailableCommand[] },
  ): AcpSessionOpened => {
    handlers.update(sessionId, {
      type: "commands",
      names: commandNamesV2(response.availableCommands),
    });
    return { sessionId, configOptions: configOptionsV2(response.configOptions) };
  };
  const prompt = (
    sessionId: string,
    text: string,
    kind: "prompt" | "steer",
    submissionId?: string,
  ) => {
    // PromptRequest.idempotencyKey: dist/v2/unstable/schema/types.gen.d.ts:7553-7570.
    // Exact text and operation keep changed input and steering distinct from a retry.
    const idempotencyKey =
      submissionId === undefined
        ? undefined
        : createHash("sha256")
            .update(JSON.stringify([sessionId, kind, submissionId, text]))
            .digest("hex");
    const request: PromptRequest = { sessionId, prompt: [{ type: "text", text }] };
    if (idempotencyKey !== undefined) request.idempotencyKey = idempotencyKey;
    return (signal?: AbortSignal) =>
      agent.request("session/prompt", request, signal ? { cancellationSignal: signal } : undefined);
  };
  const driverConnection: AcpDriverConnection = {
    protocolVersion: 2,
    capabilities: peerCapabilitiesV2(initialized),
    authMethods: authMethodsV2(initialized.authMethods),
    agentInfo: { name: initialized.info.name, version: initialized.info.version },
    closed: connection.closed,
    newSession: (setup, signal) =>
      call(async () => {
        const created = await sessions.create(() =>
          agent.request("session/new", setupV2(setup), bounded(signal)),
        );
        sessions.get(created.sessionId);
        return opened(created.sessionId, created);
      }),
    // v2 has no session/load: resume with a replay from the start (ReplayFrom :7307).
    loadSession: (sessionId, setup, signal) =>
      call(async () => {
        sessions.get(sessionId);
        sessions.get(sessionId).turns.resume();
        const resumed = await sessions.resume(sessionId, true, async () => ({
          ...(await agent.request(
            "session/resume",
            { sessionId, ...setupV2(setup), replayFrom: { type: "start" } },
            bounded(signal),
          )),
          sessionId,
        }));
        return opened(sessionId, resumed);
      }),
    resumeSession: (sessionId, setup, signal, replayFrom) =>
      call(async () => {
        sessions.get(sessionId);
        sessions.get(sessionId).turns.resume();
        const request: ResumeSessionRequest = { sessionId, ...setupV2(setup) };
        if (replayFrom === "start") request.replayFrom = { type: "start" };
        const resumed = await sessions.resume(sessionId, replayFrom === "start", async () => ({
          ...(await agent.request("session/resume", request, bounded(signal))),
          sessionId,
        }));
        return opened(sessionId, resumed);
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
        return configOptionsV2(options.configOptions);
      }),
    setConfigOption: (sessionId, configId, value, signal) =>
      call(async () => {
        const updated = await agent.request(
          "session/set_config_option",
          value.type === "boolean"
            ? { sessionId, configId, type: "boolean", value: value.value }
            : { sessionId, configId, type: "id", value: value.value },
          bounded(signal),
        );
        return configOptionsV2(updated.configOptions);
      }),
    // The turn ends with the idle state_update, not the prompt response (see turns.ts).
    prompt: (sessionId, text, submissionId, awaitFollowUp) =>
      Effect.suspend(() =>
        sessions.run(
          sessionId,
          sessions
            .get(sessionId)
            .turns.runPrompt(
              prompt(sessionId, text, "prompt", submissionId),
              submissionId !== undefined,
              awaitFollowUp,
            ),
        ),
      ).pipe(
        Effect.mapError(
          (error) =>
            new NativeLifecycleError({ cause: requestError(error, undefined, connection.signal) }),
        ),
      ),
    cancel: (sessionId) =>
      call(async () => {
        sessions.get(sessionId).turns.beginCancel();
        const delegated = sessions.cancellation.interrupt(sessionId, cancelWork);
        try {
          await Promise.all([agent.notify("session/cancel", { sessionId }), delegated]);
        } finally {
          sessions.get(sessionId).turns.cancel();
        }
      }),
    cancellable: (sessionId) => sessions.cancellation.cancellable(sessionId),
    cancelWork: (sessionId, target) =>
      call(() => sessions.cancellation.cancel(sessionId, target, cancelWork)),
    // Native steering: a prompt during the turn joins it. Without a turn the agent would
    // start a detached one, so nothing is sent.
    steer: (sessionId, text, submissionId) =>
      Effect.suspend(() =>
        sessions.get(sessionId).turns.steer(prompt(sessionId, text, "steer", submissionId)),
      ).pipe(
        Effect.mapError(
          (error) =>
            new NativeLifecycleError({
              cause: requestError(error.cause, undefined, connection.signal),
            }),
        ),
      ),
    authenticate: (methodId, signal) =>
      call(async () => {
        await agent.request("auth/login", { methodId }, bounded(signal));
      }),
    logout: (signal) =>
      call(async () => {
        await agent.request("auth/logout", {}, bounded(signal));
      }),
    authStatus: (signal) =>
      call(async () => {
        const status = await agent.request("auth/status", {}, bounded(signal));
        return authSnapshot(status);
      }),
    sessionStatus: (sessionId, signal) =>
      call(async () => {
        const snapshot = await agent.request("session/status", { sessionId }, bounded(signal));
        const result: HarnessSessionStatus = {
          status: snapshot.status === "open" ? "open" : "saved",
        };
        const state = snapshot.state;
        if (result.status !== "open" || !state) return result;
        const normalized: HarnessSessionState = { state: "unknown" };
        if (StateUpdate.isRunning(state)) normalized.state = "running";
        else if (StateUpdate.isIdle(state)) normalized.state = "idle";
        else if (StateUpdate.isRequiresAction(state)) normalized.state = "requires_action";
        const active = StateUpdate.isRunning(state) || StateUpdate.isRequiresAction(state);
        if (active || StateUpdate.isIdle(state) || StateUpdate.isUnknown(state)) {
          if (state.background != null)
            normalized.background = state.background.map<HarnessSessionBackgroundWork>((work) => {
              if (BackgroundWork.isTerminal(work))
                return { type: "terminal", terminalId: work.terminalId };
              if (BackgroundWork.isToolCall(work))
                return { type: "tool_call", toolCallId: work.toolCallId };
              if (BackgroundWork.isSubagent(work))
                return { type: "subagent", sessionId: work.sessionId };
              return { type: "unknown" };
            });
          if (StateUpdate.isIdle(state) && state.stopReason != null)
            normalized.stopReason = state.stopReason;
        }
        // Do not route snapshots through turns.onState: idle is not a new completion
        // (SDK dist/v2/unstable/schema/types.gen.d.ts:3600-3601).
        result.state = normalized;
        return result;
      }),
    provideMcpServer: (name, handler) => {
      const registration = mcp.registerServer(agent, { name, handler });
      return { declaration: registration.declaration, dispose: () => registration.dispose() };
    },
    close: (error) => connection.close(error),
  };
  return driverConnection;
}

async function initialize(
  transport: AcpTransport,
  handlers: AcpDriverHandlers,
  signal: AbortSignal,
): Promise<AcpInitializeOutcome> {
  const sessions = new Sessions(handlers);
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
    .onNotification("session/update", ({ params }) => {
      sessions.update(params.sessionId, params.update);
    })
    .onRequest("session/request_permission", ({ params, signal: request }) =>
      sessions.request(permissionRequestV2(params), request),
    )
    .onRequest("elicitation/create", ({ params, signal: request }) =>
      params.mode === "form"
        ? sessions.request(elicitationRequestV2(params), request)
        : requestUrl(params, request, handlers),
    );
  // A v1 agent answers a v2 initialize with protocolVersion 1 and a v1 result, which the v2
  // SDK rejects before returning it, so the offered version is read off the wire.
  const wire = ndJsonStream(transport.output, transport.input);
  let offered: number | undefined;
  const readable = wire.readable.pipeThrough(
    new TransformStream<AnyMessage, AnyMessage>({
      transform(message, controller) {
        if (offered === undefined) {
          const parsed = initializeResult.safeParse(message);
          if (parsed.success) offered = parsed.data.result.protocolVersion;
        }
        controller.enqueue(message);
      },
    }),
  );
  const connection = app.connect({ writable: wire.writable, readable });
  let initialized: InitializeResponse;
  try {
    const snapshot = connection.agent.request(
      "initialize",
      {
        protocolVersion: PROTOCOL_VERSION,
        info: { name: "substrate", version: "1.0.0" },
        capabilities: handlers.urlRequest
          ? { ...clientCapabilities, elicitation: { ...clientCapabilities.elicitation, url: {} } }
          : clientCapabilities,
      },
      bounded(signal),
    );
    initialized = await snapshot;
  } catch (error) {
    connection.close();
    if (offered !== undefined && offered !== PROTOCOL_VERSION)
      return { type: "retry", versions: [offered] };
    const rejected = unsupportedVersion.safeParse(error);
    if (rejected.success) return { type: "retry", versions: rejected.data.data.supported };
    return native(() => Promise.reject(error));
  }
  return {
    type: "ready",
    connection: connectionV2(connection, initialized, sessions, handlers, mcp),
  };
}

export const v2Driver: ProtocolDriver = { version: 2, initialize };
