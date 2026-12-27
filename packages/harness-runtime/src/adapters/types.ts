import type {
  AdapterCapabilities,
  AgentRequestResponse,
  HarnessAgent,
  HarnessCancellationTarget,
  HarnessEventBody,
  HarnessSessionInspection,
  InterruptReceipt,
  McpTransport,
  TurnInput,
  TurnKind,
  TurnResult,
} from "@substrate/contracts/harness-runtime";

import type { AcpDiagnosticLog } from "../acp/connection/diagnostics.ts";
import type { McpLease } from "../mcp/mcp.ts";
import type { Lifecycle } from "../native.ts";
import type { ExecutionProbe } from "./execution-probe.ts";
import type { HostTools } from "./tool-label.ts";

/**
 * turn: the event belongs to the host's live turn, if one is live.
 * session: native output outside any turn of ours, such as a turn the harness started itself.
 */
export type EventScope = "turn" | "session";

/**
 * A user MCP connection ready for session setup. Secrets are already added: environment holds
 * the vault's values, and a credentialed remote server points at the host's loopback proxy.
 */
export type ResolvedMcpServer =
  | {
      name: string;
      transport: "stdio";
      command: string;
      args: string[];
      environment: Record<string, string>;
    }
  | {
      name: string;
      transport: Exclude<McpTransport, "stdio">;
      url: string;
      headers: Record<string, string>;
    };

export interface AdapterContext {
  log?: AcpDiagnosticLog;
  /** Explicit history resynchronization for a resumed session. */
  replayFrom?: "start";
  model?: HarnessAgent["model"];
  sessionTitle?: string;
  directory: string;
  /**
   * The session's own folder, with its instructions file and skills, when the session works in
   * another directory. The adapter adds it to the session as an extra root.
   */
  managedDirectory?: string;
  /**
   * Stable MCP endpoint and token for the native session's configuration. The host binds the
   * current turn's context to it at each turn and unbinds it when the turn ends, so calls made
   * outside a turn fail.
   */
  lease?: McpLease;
  hostTools?: HostTools;
  /** Isolated harness instrumentation, disabled unless explicitly supplied by the host. */
  executionProbe?: ExecutionProbe;
  /** The agent's MCP connections. The adapter passes them on every session setup. */
  mcpServers?: ResolvedMcpServer[];
  /** Device-local invalidation hint, separate from transcript and server events. */
  authChanged?(): void;
  /** The host adds sessionId, organizationId, turnId, generation and timestamp. */
  emit(event: HarnessEventBody, scope?: EventScope): void;
}

/** Per-turn options. Native prompts are routed through the host for each live turn. */
export interface TurnOptions {
  mode: TurnKind;
}

type AdapterResult<A, Mode> = Mode extends "promise" ? Promise<A> : Lifecycle<A>;

interface Adapter<Mode extends "promise" | "effect"> {
  readonly capabilities: AdapterCapabilities;
  readonly nativeSessionId: string;
  /** Resolves when the native turn ends. Events stream through AdapterContext.emit meanwhile. */
  turn(input: TurnInput, options: TurnOptions): AdapterResult<TurnResult, Mode>;
  steer?(input: {
    inputId: string;
    text: string;
    submissionId?: string;
  }): AdapterResult<void, Mode>;
  /** Native compaction can continue after a turn or compact command returns. */
  readonly compacting?: boolean;
  compact?(): AdapterResult<void, Mode>;
  /** Read-only, on-demand native status and timeline positions. */
  inspect?(): AdapterResult<HarnessSessionInspection, Mode>;
  cancelWork?(target: HarnessCancellationTarget): AdapterResult<void, Mode>;
  interrupt(): AdapterResult<InterruptReceipt, Mode>;
  respond(requestId: string, response: AgentRequestResponse | null): AdapterResult<void, Mode>;
  disconnect(): AdapterResult<void, Mode>;
  /**
   * Resolves when the native process or connection ends by itself. The host then closes the
   * session with session.closed { native_exited }.
   */
  readonly closed?: AdapterResult<void, Mode>;
}

/** The host lifts injected Promise adapters once, at the package boundary. */
export type NativeAdapter = Adapter<"promise">;
export type SessionAdapter = Adapter<"effect">;
