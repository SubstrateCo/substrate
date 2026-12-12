import type {
  HarnessAgent,
  HarnessConfiguration,
  HarnessEventBody,
  HarnessHost,
  HarnessKind,
  HarnessSessionRef,
  ToolProvider,
  TurnResult,
} from "@substrate/contracts/harness-runtime";

import type { AcpDiagnosticFields, AcpDiagnosticLog } from "../acp/connection/diagnostics.ts";
import type { AdapterContext, NativeAdapter } from "../adapters/types.ts";
import type { InstallOptions, Installs } from "../install/jobs.ts";
import type { UpdateChecks } from "../install/updates.ts";
import type { McpCredentialSource, McpProxyLease } from "../mcp/mcp-proxy.ts";
import type { McpLease } from "../mcp/mcp.ts";
import type { SignInOptions, SignIns } from "../sign-in.ts";
import type { NativeSessionState } from "./session-machine.ts";
import type { Deferred, Scope } from "effect";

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
  /** Secrets for the agent's MCP connections. Without it, credentialed servers are omitted. */
  credentials?: McpCredentialSource;
  clock?: HostClock;
  signIn?: Partial<Omit<SignInOptions, "cwd">>;
  install?: Partial<Omit<InstallOptions, "cwd" | "isBusy">>;
  updates?: UpdateChecks;
}

export interface RuntimeHarnessHost extends HarnessHost {
  /** Each live turn ends before its session.closed, independent of the active organization. */
  closeOrganization(organizationId: string): Promise<void>;
  signIn: SignIns["start"];
  readSignIn(input: Parameters<SignIns["read"]>[0]): Promise<ReturnType<SignIns["read"]>>;
  sendSignInInput(input: Parameters<SignIns["write"]>[0]): Promise<void>;
  cancelSignIn: SignIns["cancel"];
  signOut: SignIns["signOut"];
  /** Updates are refused while the harness has open or opening sessions. */
  installHarness: Installs["start"];
  readInstall(input: Parameters<Installs["read"]>[0]): Promise<ReturnType<Installs["read"]>>;
  cancelInstall: Installs["cancel"];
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
  routes?: McpProxyLease[];
  closed?: Promise<void>;
}

export interface OpeningSession {
  lifecycle: SessionLifecycle;
  organizationId: string;
  agentId: string;
  promise: Promise<HarnessSessionRef>;
}

export interface LiveSession extends SessionLifecycle {
  diagnostics: AcpDiagnosticFields;
  log: AcpDiagnosticLog;
  ref: HarnessSessionRef;
  agent: HarnessAgent;
  adapter: NativeAdapter;
  epoch: number;
  mcpServers: string;
  workspace?: string;
  turn?: LiveTurn;
  idleSince: number;
  folder: string;
  prefixFile: string;
}
