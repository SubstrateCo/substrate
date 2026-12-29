import type {
  HarnessAgent,
  HarnessConfiguration,
  HarnessEventBody,
  HarnessHost,
  HarnessKind,
  HarnessMcpServer,
  HarnessSessionRef,
  ToolProvider,
  TurnResult,
} from "@substrate/contracts/harness-runtime";

import type { AcpDiagnosticFields, AcpDiagnosticLog } from "../acp/connection/diagnostics.ts";
import type { DetectEnvironment } from "../acp/detect/detect.ts";
import type { ExecutionMatch, ExecutionProbe } from "../adapters/execution-probe.ts";
import type { AdapterContext, NativeAdapter, SessionAdapter } from "../adapters/types.ts";
import type { InstallOptions, Installs } from "../install/jobs.ts";
import type { UpdateChecks } from "../install/updates.ts";
import type { McpCredentialSource } from "../mcp/mcp-proxy.ts";
import type { McpLease } from "../mcp/mcp.ts";
import type { Lifecycle } from "../native.ts";
import type { SignInOptions, SignIns } from "../sign-in.ts";
import type { NativeSessionState } from "./session-machine.ts";
import type { Deferred, Effect, Scope } from "effect";

export type ConnectNative = (
  harness: HarnessKind,
  context: AdapterContext,
  prefix: string,
  resumeId?: string,
) => Promise<NativeAdapter>;

export interface HostClock {
  now(): number;
  /** Runs callback once after milliseconds. The timer does not keep the process alive. */
  later(callback: () => void, milliseconds: number): () => void;
}

export interface HarnessHostOptions<Binding = unknown> {
  accountDirectory: string;
  /** Already materialized in this account before the idle host stopped. */
  resumeConfigurations?: readonly HarnessConfiguration[];
  log?: AcpDiagnosticLog;
  onAuthChange?: (harness: HarnessKind) => void;
  onStatusChange?: (harness: HarnessKind) => void;
  /** Host tools, served through a session's MCP lease only during its live turn. */
  tools?: ToolProvider<Binding>;
  keepAliveMs?: number;
  interruptGraceMs?: number;
  /** Test seam. Defaults to the registry's native adapters and executable resolution. */
  connect?: ConnectNative;
  /** Portable executable and adapter-package resolution; defaults to the running JS environment. */
  detectionEnvironment?: DetectEnvironment;
  /** Opt-in isolated instrumentation. The matcher adds no input to events or diagnostics. */
  executionProbe?: Pick<ExecutionProbe, "command" | "cwd"> & {
    observe(
      match: ExecutionMatch & { sessionId: string; turnId: string; generation: number },
    ): void;
  };
  /** Secrets for the agent's MCP connections. Without it, credentialed servers are omitted. */
  credentials?: McpCredentialSource;
  clock?: HostClock;
  signIn?: Partial<Omit<SignInOptions, "cwd">>;
  install?: Partial<Omit<InstallOptions, "cwd" | "isBusy">>;
  updates?: UpdateChecks;
}

type HostMethod<F extends (...args: never[]) => Lifecycle<unknown>> = (
  ...args: Parameters<F>
) => Promise<Effect.Success<ReturnType<F>>>;

export interface RuntimeHarnessHost extends HarnessHost {
  /** Each live turn ends before its session.closed, independent of the active organization. */
  closeOrganization(organizationId: string): Promise<void>;
  /** Revoke remote routes now; reopen affected sessions after their current turn. */
  resetMcpConnection(input: {
    organizationId: string;
    connectionId: string;
    agentId?: string;
  }): Promise<void>;
  signIn: HostMethod<SignIns["start"]>;
  readSignIn(input: Parameters<SignIns["read"]>[0]): Promise<ReturnType<SignIns["read"]>>;
  sendSignInInput(input: Parameters<SignIns["write"]>[0]): Promise<void>;
  cancelSignIn: HostMethod<SignIns["cancel"]>;
  signOut: HostMethod<SignIns["signOut"]>;
  /** Updates are refused while the harness has open or opening sessions. */
  installHarness: HostMethod<Installs["start"]>;
  readInstall(input: Parameters<Installs["read"]>[0]): Promise<ReturnType<Installs["read"]>>;
  cancelInstall: HostMethod<Installs["cancel"]>;
}

export type CloseReason = Extract<HarnessEventBody, { type: "session.closed" }>["reason"];
type SessionScope = { sessionId: string; organizationId: string };
export type EmitHostEvent = (scope: SessionScope, body: HarnessEventBody, turn?: LiveTurn) => void;

export interface LiveTurn {
  turnId: string;
  generation: number;
  settled: Deferred.Deferred<void>;
  force(result: TurnResult): void;
  escalateInterrupt?: () => void;
}

export interface SessionLifecycle {
  state: NativeSessionState;
  /** Owns the session's close finalizer. Closing the session closes this scope. */
  scope: Scope.Closeable;
  reason?: CloseReason;
  lease?: McpLease;
  /** Revoked before disconnect, even if the adapter is still opening. */
  credentials: Scope.Closeable;
  mcpCredentials: Scope.Closeable;
  mcpConnectionIds: readonly string[];
  closed?: Lifecycle<void>;
}

export interface OpeningSession {
  lifecycle: SessionLifecycle;
  organizationId: string;
  agentId: string;
  result: Lifecycle<HarnessSessionRef>;
}

export interface LiveSession extends SessionLifecycle {
  diagnostics: AcpDiagnosticFields;
  log: AcpDiagnosticLog;
  ref: HarnessSessionRef;
  agent: HarnessAgent;
  adapter: SessionAdapter;
  epoch: number;
  mcpServers: readonly HarnessMcpServer[];
  workspace?: string;
  turn?: LiveTurn;
  idleSince: number;
  folder: string;
  prefixFile: string;
}
