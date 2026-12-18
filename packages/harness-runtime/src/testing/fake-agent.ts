import type { QuotaSnapshot, QuotaFailure } from "@substrate/contracts/harness-runtime";

import type { AcpProcess } from "../acp/connection/connection.ts";
import type { JsonValue } from "../json.ts";
import { fakeRecorder, promptText } from "./fake-agent-record.ts";
import {
  fakeAgentAppV2,
  fakeGate,
  type FakeGate,
  type FakeV2Answers,
  type FakeV2Options,
  type FakeV2Step,
} from "./fake-agent-v2.ts";
import {
  agentProtocolRouter,
  type AgentConnector,
  type Stream,
} from "@agentclientprotocol/sdk/experimental/v2/unstable";
import {
  agent,
  ndJsonStream,
  RequestError,
  type AgentCapabilities,
  type AgentContext,
  isMcpServerAcp,
  McpOverAcpCaller,
  type AuthMethod,
  type CreateElicitationResponse,
  type McpOutcome,
  type ElicitationSchema,
  type PermissionOption,
  type RequestPermissionResponse,
  type SessionConfigOption,
  type SessionUpdate,
  type StopReason,
  type ToolCallStatus,
  type ToolKind,
  type Usage,
} from "@agentclientprotocol/sdk/unstable";
import { Readable, Writable } from "node:stream";
import { z } from "zod";

type V1Update = SessionUpdate | { method: string; params: JsonValue };

export type FakeStep =
  | { quota: QuotaSnapshot }
  | { v1Update: V1Update; sessionId?: string }
  | { child: { sessionId: string; parent?: string; running: boolean } }
  | { text: string; messageId?: string }
  | {
      tool: {
        id: string;
        title: string;
        name?: string;
        kind?: ToolKind;
        rawInput?: unknown;
        status?: ToolCallStatus;
      };
    }
  | { toolDone: { id: string; status: "completed" | "failed" } }
  | FakeV2Step
  | { usage: { used: number; size: number } }
  | { compaction: string }
  | { notice: { severity: string; title: string; description?: string } }
  | { permission: { toolCallId: string; options?: PermissionOption[]; sessionId?: string } }
  | {
      elicitation: {
        message: string;
        requestedSchema: ElicitationSchema;
        withdrawAfterMs?: number;
      };
    }
  | { mcp: { server: string; method: string; params?: { [key: string]: JsonValue } } }
  | { waitForCancel: true }
  | { waitForSteer: true }
  | { exit: number };

export interface FakeAgentScript {
  quota?: QuotaSnapshot;
  promptQuotaFailure?: QuotaFailure;
  protocolVersions?: number[];
  rejectUnsupportedVersion?: boolean;
  agentInfo?: { name: string; version: string };
  agentCapabilities?: AgentCapabilities;
  sessionStatus?: string;
  meta?: { steering: { supported: boolean } };
  authMethods?: AuthMethod[];
  requireAuth?: boolean;
  /** auth/status answer. Default: authenticated, or unauthenticated until sign-in. */
  authState?: string;
  authAccounts?: { label: string; email?: string }[];
  authUrl?: { elicitationId: string; url: string; message: string };
  commands?: string[];
  configOptions?: SessionConfigOption[];
  ignoreConfigChanges?: boolean;
  rejectTitle?: boolean;
  turns?: Record<string, FakeStep[]>;
  defaultTurn?: FakeStep[];
  stopReason?: StopReason;
  promptUsage?: Usage;
  /** v1 notifications emitted after the foreground prompt has returned. */
  afterPrompt?: V1Update[];
  /** v1: answer an injected steer only after the prompt response for its turn has gone out. */
  steerReplyAfterTurn?: boolean;
  v2?: FakeV2Options;
}

export interface FakeAgentRecord {
  calls: { method: string; params: object }[];
  permissions: (RequestPermissionResponse | FakeV2Answers["permission"])[];
  elicitations: (CreateElicitationResponse | FakeV2Answers["elicitation"])[];
  steers: string[];
  mcp: (McpOutcome | { acpError: { code: number; message: string } })[];
  waits: ("waitForCancel" | "waitForSteer" | "waitForRelease")[];
}

export type FakeRecordChanged = () => void;

const acpError = z.object({ code: z.number(), message: z.string() });

function newRecord(): FakeAgentRecord {
  return { calls: [], permissions: [], elicitations: [], steers: [], mcp: [], waits: [] };
}

const steerRequest = z.object({
  sessionId: z.string(),
  prompt: z.array(z.object({ type: z.string(), text: z.string().optional() })),
});

const permissionOptions: PermissionOption[] = [
  { optionId: "allow", name: "Allow", kind: "allow_once" },
  { optionId: "reject", name: "Reject", kind: "reject_once" },
];

function fakeAgentApp(
  script: FakeAgentScript,
  record: FakeAgentRecord,
  exit: (code: number) => void,
  changed: FakeRecordChanged,
  gate: FakeGate,
) {
  const supported = script.protocolVersions ?? [1];
  let authed = !script.requireAuth;
  let sessions = 0;
  let configOptions = structuredClone(script.configOptions ?? []);
  let running:
    | { sessionId: string; cancelled: boolean; cancel(): void; steer(): void; done: Promise<void> }
    | undefined;
  const acpServers = new Map<string, Map<string, string>>();
  const caller = new McpOverAcpCaller({ clientInfo: { name: "fake-agent", version: "1.0.0" } });
  const declare = (sessionId: string, servers: unknown[]) =>
    acpServers.set(
      sessionId,
      new Map(
        servers.flatMap((server) =>
          isMcpServerAcp(server) ? [[server.name, server.serverId] as const] : [],
        ),
      ),
    );
  const { log, wait } = fakeRecorder(record, changed);
  const send = (client: AgentContext, sessionId: string, update: V1Update) =>
    "method" in update
      ? client.notify(update.method, update.params)
      : client.notify("session/update", { sessionId, update });
  const announceCommands = (client: AgentContext, sessionId: string) => {
    if (!script.commands) return;
    const commands = script.commands;
    setTimeout(() => {
      void send(client, sessionId, {
        sessionUpdate: "available_commands_update",
        availableCommands: commands.map((name) => ({ name, description: name })),
      }).catch(() => {});
    }, 0);
  };
  const requireAuth = () => {
    if (!authed) throw RequestError.authRequired();
  };

  async function run(client: AgentContext, sessionId: string, steps: FakeStep[]) {
    const cancel = Promise.withResolvers<void>();
    let steered = Promise.withResolvers<void>();
    const done = Promise.withResolvers<void>();
    const state = {
      sessionId,
      cancelled: false,
      cancel: () => {
        state.cancelled = true;
        cancel.resolve();
      },
      steer: () => steered.resolve(),
      done: done.promise,
    };
    running = state;
    try {
      for (const step of steps) {
        if (state.cancelled) break;
        if ("quota" in step) await client.notify("quota/status_update", step.quota);
        else if ("v1Update" in step) await send(client, step.sessionId ?? sessionId, step.v1Update);
        else if ("child" in step)
          await send(client, step.child.parent ?? sessionId, {
            sessionUpdate: "subagent_update",
            sessionId: step.child.sessionId,
            state: step.child.running ? { state: "running" } : { state: "idle" },
          });
        else if ("text" in step)
          await send(client, sessionId, {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: step.text },
            messageId: step.messageId,
          });
        else if ("tool" in step)
          await send(client, sessionId, {
            sessionUpdate: "tool_call",
            toolCallId: step.tool.id,
            title: step.tool.title,
            name: step.tool.name,
            kind: step.tool.kind,
            rawInput: step.tool.rawInput,
            status: step.tool.status ?? "pending",
          });
        else if ("toolDone" in step)
          await send(client, sessionId, {
            sessionUpdate: "tool_call_update",
            toolCallId: step.toolDone.id,
            status: step.toolDone.status,
          });
        else if ("usage" in step)
          await send(client, sessionId, { sessionUpdate: "usage_update", ...step.usage });
        else if ("compaction" in step)
          await send(client, sessionId, {
            sessionUpdate: "compaction_update",
            compactionId: "compaction-1",
            status: step.compaction,
          });
        else if ("notice" in step)
          await send(client, sessionId, { sessionUpdate: "notice", ...step.notice });
        else if ("permission" in step)
          record.permissions.push(
            await client.request("session/request_permission", {
              sessionId: step.permission.sessionId ?? sessionId,
              toolCall: { toolCallId: step.permission.toolCallId, title: "Run tool" },
              options: step.permission.options ?? permissionOptions,
            }),
          );
        else if ("elicitation" in step) {
          const withdraw = step.elicitation.withdrawAfterMs;
          try {
            record.elicitations.push(
              await client.request(
                "elicitation/create",
                {
                  sessionId,
                  mode: "form",
                  message: step.elicitation.message,
                  requestedSchema: step.elicitation.requestedSchema,
                },
                withdraw === undefined
                  ? undefined
                  : {
                      cancellationSignal: AbortSignal.timeout(withdraw),
                      stopWaitingOnCancel: true,
                    },
              ),
            );
          } catch (error) {
            if (withdraw === undefined) throw error;
            record.elicitations.push({ action: "cancel" });
          }
        } else if ("mcp" in step) {
          const serverId = acpServers.get(sessionId)?.get(step.mcp.server) ?? step.mcp.server;
          try {
            record.mcp.push(
              await caller.request(client, serverId, step.mcp.method, step.mcp.params),
            );
          } catch (error) {
            const parsed = acpError.safeParse(error);
            record.mcp.push({
              acpError: parsed.success
                ? { code: parsed.data.code, message: parsed.data.message }
                : { code: 0, message: String(error) },
            });
          }
        } else if ("waitForCancel" in step) {
          wait("waitForCancel");
          await cancel.promise;
        } else if ("waitForRelease" in step) {
          wait("waitForRelease");
          await Promise.race([gate.wait(), cancel.promise]);
        } else if ("waitForSteer" in step) {
          wait("waitForSteer");
          await Promise.race([steered.promise, cancel.promise]);
          steered = Promise.withResolvers<void>();
        } else if ("exit" in step) {
          exit(step.exit);
          await new Promise(() => {});
        }
      }
    } finally {
      running = undefined;
      done.resolve();
    }
    return state.cancelled;
  }

  return agent({ name: "fake-agent" })
    .onRequest("quota/status", ({ params }) => {
      log("quota/status", params);
      return script.quota ?? { pools: [] };
    })
    .onRequest("initialize", ({ params }) => {
      log("initialize", params);
      const requested = params.protocolVersion;
      let version = requested;
      if (!supported.includes(requested)) {
        if (script.rejectUnsupportedVersion)
          throw RequestError.unsupportedProtocolVersion(requested, supported);
        version = Math.max(...supported);
      }
      return {
        protocolVersion: version,
        agentCapabilities: script.agentCapabilities ?? {},
        authMethods: script.authMethods ?? [],
        agentInfo: script.agentInfo ?? { name: "fake-agent", version: "1.0.0" },
        _meta: script.meta ?? null,
      };
    })
    .onRequest("authenticate", async ({ params, client, requestId, signal }) => {
      log("authenticate", params);
      if (script.authUrl) {
        const answer = await client.request(
          "elicitation/create",
          {
            mode: "url",
            requestId,
            ...script.authUrl,
          },
          { cancellationSignal: signal },
        );
        record.elicitations.push(answer);
        changed();
        if (answer.action !== "accept") throw RequestError.authRequired();
        await client.notify("elicitation/complete", {
          elicitationId: script.authUrl.elicitationId,
        });
      }
      authed = true;
      if (script.authAccounts)
        await client.notify("auth/status_update", {
          state: "authenticated",
          accounts: script.authAccounts,
        });
      return {};
    })
    .onRequest("logout", ({ params }) => {
      log("logout", params);
      authed = !script.requireAuth;
      return {};
    })
    .onRequest("auth/status", ({ params }) => {
      log("auth/status", params);
      return {
        state: script.authState ?? (authed ? "authenticated" : "unauthenticated"),
        accounts: script.authAccounts,
      };
    })
    .onRequest("session/new", ({ params, client }) => {
      log("session/new", params);
      requireAuth();
      if (!script.ignoreConfigChanges)
        for (const value of params.configOptions ?? [])
          configOptions = configOptions.map((option) =>
            option.id === value.configId && option.type === "select" && !("type" in value)
              ? { ...option, currentValue: value.value }
              : option,
          );
      const sessionId = `fake-session-${++sessions}`;
      declare(sessionId, params.mcpServers);
      announceCommands(client, sessionId);
      return { sessionId, configOptions };
    })
    .onRequest("session/load", async ({ params, client }) => {
      log("session/load", params);
      requireAuth();
      declare(params.sessionId, params.mcpServers);
      await send(client, params.sessionId, {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "replayed history" },
      });
      announceCommands(client, params.sessionId);
      return { configOptions };
    })
    .onRequest("session/status", ({ params }) => {
      log("session/status", params);
      return { status: script.sessionStatus ?? "saved" };
    })
    .onRequest("session/resume", ({ params, client }) => {
      log("session/resume", params);
      requireAuth();
      declare(params.sessionId, params.mcpServers ?? []);
      announceCommands(client, params.sessionId);
      return { configOptions };
    })
    .onRequest("session/options", ({ params }) => {
      log("session/options", params);
      return { configOptions };
    })
    .onRequest("session/set_title", ({ params }) => {
      log("session/set_title", params);
      if (script.rejectTitle) throw new Error("Title unavailable");
      return { title: params.title };
    })
    .onRequest("session/close", ({ params }) => {
      log("session/close", params);
      running?.cancel();
      return {};
    })
    .onRequest("session/delete", ({ params }) => {
      log("session/delete", params);
      return {};
    })
    .onRequest("session/set_config_option", ({ params }) => {
      log("session/set_config_option", params);
      if (!script.ignoreConfigChanges && !("type" in params))
        configOptions = configOptions.map((option) =>
          option.id === params.configId && option.type === "select"
            ? { ...option, currentValue: params.value }
            : option,
        );
      return { configOptions };
    })
    .onRequest("_session/steering", steerRequest, ({ params }) => {
      log("_session/steering", params);
      if (!running) return { outcome: "promptRequired", reason: "noRunningTurn" };
      record.steers.push(promptText(params.prompt));
      running.steer();
      if (!script.steerReplyAfterTurn) return { outcome: "injected" };
      // The prompt handler answers when the run ends; a later timer lets that answer go first.
      return running.done
        .then(() => new Promise((resolve) => setTimeout(resolve, 10)))
        .then(() => ({ outcome: "injected" }));
    })
    .onRequest("session/prompt", async ({ params, client }) => {
      log("session/prompt", params);
      const text = promptText(params.prompt);
      const steps =
        text === "/compact" && script.commands?.includes("compact")
          ? [{ compaction: "in_progress" }, { compaction: "completed" }]
          : (script.turns?.[text] ?? script.defaultTurn ?? [{ text: "ok" }]);
      const cancelled = await run(client, params.sessionId, steps);
      if (script.promptQuotaFailure)
        throw new RequestError(-32003, "Usage limit reached", script.promptQuotaFailure);
      const followUp = script.afterPrompt;
      if (followUp && !cancelled)
        setImmediate(async () => {
          for (const update of followUp) await send(client, params.sessionId, update);
        });
      return {
        stopReason: cancelled ? "cancelled" : (script.stopReason ?? "end_turn"),
        usage: script.promptUsage ?? null,
      };
    })
    .onNotification("session/cancel", ({ params }) => {
      log("session/cancel", params);
      if (params.sessionId === running?.sessionId) running.cancel();
    });
}

interface FakeConnection {
  close(): void;
  closed: Promise<void>;
}

function connectFakeAgent(
  script: FakeAgentScript,
  record: FakeAgentRecord,
  exit: (code: number) => void,
  changed: FakeRecordChanged,
  stream: Stream,
  gate: FakeGate = fakeGate(),
): FakeConnection {
  const supported = script.protocolVersions ?? [1];
  if (!supported.includes(2))
    return fakeAgentApp(script, record, exit, changed, gate).connect(stream);
  const opened: { close(): void }[] = [];
  const tracked = (app: { connect(stream: Stream): { close(): void } }): AgentConnector => ({
    connect: (routed) => {
      const connection = app.connect(routed);
      opened.push(connection);
      return connection;
    },
  });
  const router = agentProtocolRouter().withV2(
    tracked(fakeAgentAppV2(script, record, exit, changed, gate)),
  );
  if (supported.includes(1))
    router.withV1(tracked(fakeAgentApp(script, record, exit, changed, gate)));
  const routed = router.connect(stream);
  return { close: () => opened.forEach((connection) => connection.close()), closed: routed.closed };
}

export interface FakeAgent extends AcpProcess {
  record: FakeAgentRecord;
  until(check: (record: FakeAgentRecord) => boolean): Promise<void>;
  /** Lets prompts waiting at a waitForRelease step continue. */
  release(): void;
}

export function startFakeAgent(script: FakeAgentScript): FakeAgent {
  const record = newRecord();
  const gate = fakeGate();
  const waiters = new Set<{ check(record: FakeAgentRecord): boolean; resolve(): void }>();
  const changed = () => {
    for (const waiter of waiters)
      if (waiter.check(record)) {
        waiters.delete(waiter);
        waiter.resolve();
      }
  };
  const toAgent = new TransformStream<Uint8Array, Uint8Array>();
  const toClient = new TransformStream<Uint8Array, Uint8Array>();
  const exited = Promise.withResolvers<Error>();
  const end = (code: number) => {
    connection.close();
    exited.resolve(new Error(`fake agent exited with code ${code}`));
  };
  const connection = connectFakeAgent(
    script,
    record,
    end,
    changed,
    ndJsonStream(toClient.writable, toAgent.readable),
    gate,
  );
  return {
    record,
    release: gate.release,
    until: (check) =>
      check(record) ? Promise.resolve() : new Promise((resolve) => waiters.add({ check, resolve })),
    transport: { output: toAgent.writable, input: toClient.readable },
    exited: exited.promise,
    stop: async () => end(0),
  };
}

if (process.env.FAKE_ACP_SCRIPT !== undefined) {
  const script: FakeAgentScript = JSON.parse(process.env.FAKE_ACP_SCRIPT);
  const record = newRecord();
  const connection = connectFakeAgent(
    script,
    record,
    (code) => process.exit(code),
    () => {},
    ndJsonStream(
      Writable.toWeb(process.stdout),
      // SAFETY: Node stdin emits Buffer (a Uint8Array); Node and DOM stream types differ only in ambient declarations here.
      Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>,
    ),
  );
  void connection.closed.then(() => process.exit(0));
}
