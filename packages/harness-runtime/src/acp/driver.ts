import type {
  HarnessCancellationTarget,
  HarnessPlan,
  HarnessSessionStatus,
  HarnessEventBody,
  NativeRequestKind,
  ToolProgress,
  Usage,
  QuotaSnapshot,
} from "@substrate/contracts/harness-runtime";

import type { JsonValue } from "../json.ts";
import type { NativeLifecycleError } from "../native.ts";
import type {
  AcpAuthMethod,
  AcpAuthStatus,
  AcpUrlRequest,
  AcpUrlResponse,
  AcpConfigOption,
  AcpPeerCapabilities,
  AcpProtocolVersion,
} from "./api.ts";
import type { AcpDiagnosticLog } from "./connection/diagnostics.ts";
import type { McpServerAdapter } from "@agentclientprotocol/sdk/experimental/mcp-server";
import type { CursorAnchor } from "@agentclientprotocol/sdk/experimental/v2/unstable";
import type {
  McpServer,
  McpServerStdio,
  McpServerRegistration,
} from "@agentclientprotocol/sdk/unstable";
import type { Effect } from "effect";

export interface AcpTransport {
  output: WritableStream<Uint8Array>;
  input: ReadableStream<Uint8Array>;
}

/** v1 supports SSE; tag its stdio variant so both drivers can narrow by transport. */
export type AcpMcpServer =
  | Exclude<McpServer, McpServerStdio>
  | (McpServerStdio & { type: "stdio" });

/**
 * Answers one inner MCP request received as `mcp/message`. The type comes from the SDK's
 * version-neutral MCP binding (dist/mcp/core.d.ts McpRequestHandler); ACP v1 and v2 share it.
 */
export type AcpMcpHandler = McpServerAdapter["handler"];

export type AcpMcpRegistration = Pick<McpServerRegistration, "declaration" | "dispose">;

export interface AcpSessionSetup {
  cwd: string;
  additionalDirectories?: string[];
  mcpServers: AcpMcpServer[];
  systemPrompt?: string;
  configOptions?: { id: string; value: AcpConfigValue }[];
}

export interface AcpSessionOpened {
  sessionId: string;
  configOptions: AcpConfigOption[];
}

export interface AcpSessionCursor {
  /** Agent-owned, opaque ID. Not a replay cursor. */
  readonly cursorId: string;
  readonly anchor: Readonly<CursorAnchor>;
  readonly capabilities: { readonly fork: boolean };
}

export type AcpUpdate =
  | { type: "text"; text: string; messageId?: string }
  | {
      type: "tool";
      toolCallId: string;
      created: boolean;
      /** Child progress does not delimit the parent's message. */
      child?: true;
      title?: string | null;
      kind?: string | null;
      name?: string | null;
      rawInput?: unknown;
      status?: ToolProgress;
      target?: string | null;
      summary?: string | null;
    }
  | { type: "plan"; plan: HarnessPlan }
  | { type: "usage"; used?: number; size?: number }
  | { type: "compaction"; compactionId: string; status: string; error?: string | null }
  | {
      type: "notice";
      severity: Extract<HarnessEventBody, { type: "notice" }>["severity"];
      message: string;
    }
  | { type: "commands"; names: string[] }
  | { type: "config"; options: AcpConfigOption[] }
  | { type: "cursor"; cursor: AcpSessionCursor }
  | { type: "cursors.reset" };

export type AcpOutput = Exclude<
  AcpUpdate,
  { type: "commands" | "config" | "cursor" | "cursors.reset" }
>;

export interface AcpClientRequest<R> {
  kind: NativeRequestKind;
  sessionId?: string;
  data: unknown;
  deny(): R;
  cancelled(): R;
  parse(response: JsonValue | undefined): R;
}

export interface AcpDriverHandlers {
  opened?(sessionId: string): void;
  diagnostic?: AcpDiagnosticLog;
  authStatus?(status: AcpAuthStatus): void;
  quotaStatus?(snapshot: QuotaSnapshot | null): void;
  urlRequest?(request: AcpUrlRequest, signal: AbortSignal): Promise<AcpUrlResponse>;
  urlComplete?(elicitationId: string): void;
  update(sessionId: string, update: AcpUpdate): void;
  request<R>(request: AcpClientRequest<R>, signal: AbortSignal): Promise<R>;
}

type AcpConfigValue = { type: "select"; value: string } | { type: "boolean"; value: boolean };

export interface AcpPromptResult {
  /** "cancelled" means the turn ended because of session/cancel. */
  stopReason: string;
  usage?: Usage;
  /** The message's outcome was already reported; do not bill its usage again. */
  duplicate?: boolean;
}

/**
 * injected: the text joined the running turn. promptRequired: no turn was running, so the
 * agent did not take the text. duplicate: insertion was already confirmed, so emit no
 * second consumption event. Other values are agent-specific.
 */
export type AcpSteerOutcome = "injected" | "duplicate" | "promptRequired" | (string & {});

export type DriverCall<A> = Effect.Effect<A, NativeLifecycleError>;

export interface AcpDriverConnection {
  readonly protocolVersion: AcpProtocolVersion;
  readonly agentInfo?: { name: string; version: string };
  readonly capabilities: AcpPeerCapabilities;
  readonly authMethods: AcpAuthMethod[];
  readonly closed: Promise<void>;
  newSession(setup: AcpSessionSetup, signal: AbortSignal): DriverCall<AcpSessionOpened>;
  loadSession(
    sessionId: string,
    setup: AcpSessionSetup,
    signal: AbortSignal,
  ): DriverCall<AcpSessionOpened>;
  resumeSession(
    sessionId: string,
    setup: AcpSessionSetup,
    signal: AbortSignal,
    /** v2 only. Omit to resume without history replay. */
    replayFrom?: "start",
  ): DriverCall<AcpSessionOpened>;
  closeSession(sessionId: string, signal: AbortSignal): DriverCall<void>;
  setSessionTitle(sessionId: string, title: string, signal: AbortSignal): DriverCall<void>;
  deleteSession(sessionId: string, signal: AbortSignal): DriverCall<void>;
  sessionOptions(cwd: string, signal: AbortSignal): DriverCall<AcpConfigOption[]>;
  setConfigOption(
    sessionId: string,
    configId: string,
    value: AcpConfigValue,
    signal: AbortSignal,
  ): DriverCall<AcpConfigOption[]>;
  prompt(
    sessionId: string,
    text: string,
    submissionId?: string,
    awaitFollowUp?: boolean,
  ): DriverCall<AcpPromptResult>;
  cancel(sessionId: string): DriverCall<void>;
  cancellable?(sessionId: string): HarnessCancellationTarget[];
  cancelWork?(sessionId: string, target: HarnessCancellationTarget): DriverCall<void>;
  steer(sessionId: string, text: string, submissionId?: string): DriverCall<AcpSteerOutcome>;
  authenticate(methodId: string, signal: AbortSignal): DriverCall<void>;
  logout(signal: AbortSignal): DriverCall<void>;
  /** auth/status. Call only when capabilities.authStatus. */
  authStatus(signal: AbortSignal): DriverCall<AcpAuthStatus>;
  quotaStatus?(signal: AbortSignal): DriverCall<QuotaSnapshot>;
  /** session/status. Call only when capabilities.sessionStatus. Never emits completion. */
  sessionStatus(sessionId: string, signal: AbortSignal): DriverCall<HarnessSessionStatus>;
  /**
   * MCP-over-ACP provider side (RFD mcp-over-acp, Draft). Registers a server that answers the
   * agent's `mcp/message` requests on this connection; the driver routes each request to the
   * handler by serverId. Declare the returned server in session setup only when
   * capabilities.mcp.acp. Optional: a driver without it gets the HTTP fallback. Each driver
   * implements it with McpOverAcpProvider from its own SDK entrypoint.
   */
  provideMcpServer?(name: string, handler: AcpMcpHandler): AcpMcpRegistration;
  close(error?: Error): void;
}

export type AcpInitializeOutcome =
  | { type: "ready"; connection: AcpDriverConnection }
  /**
   * The agent does not speak this driver's version. versions lists what it offered: the
   * version it selected, or the supported list of a -32022 error. The process must be
   * restarted before initialize runs again.
   */
  | { type: "retry"; versions: number[] };

export interface ProtocolDriver {
  readonly version: AcpProtocolVersion;
  initialize(
    transport: AcpTransport,
    handlers: AcpDriverHandlers,
    signal: AbortSignal,
  ): Promise<AcpInitializeOutcome>;
}
