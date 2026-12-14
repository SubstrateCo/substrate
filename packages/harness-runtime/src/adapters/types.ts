import type {
  AdapterCapabilities,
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
import type { JsonValue } from "../json.ts";
import type { McpLease } from "../mcp/mcp.ts";
import type { Lifecycle } from "../native.ts";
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
  /** The agent's MCP connections. The adapter passes them on every session setup. */
  mcpServers?: ResolvedMcpServer[];
  /** Device-local invalidation hint, separate from transcript and server events. */
  authChanged?(): void;
  /** The host adds sessionId, organizationId, turnId, generation and timestamp. */
  emit(event: HarnessEventBody, scope?: EventScope): void;
}

/** Per-turn options. unattended turns use the no-ask profile: every native prompt is denied. */
export interface TurnOptions {
  mode: TurnKind;
}

export interface NativeAdapter {
  readonly capabilities: AdapterCapabilities;
  readonly nativeSessionId: string;
  /** Resolves when the native turn ends. Events stream through AdapterContext.emit meanwhile. */
  turn(input: TurnInput, options: TurnOptions): Promise<TurnResult>;
  steer?(input: { inputId: string; text: string; submissionId?: string }): Promise<void>;
  compact?(): Promise<void>;
  /** Read-only, on-demand native status and timeline positions. */
  inspect?(): Promise<HarnessSessionInspection>;
  cancelWork?(target: HarnessCancellationTarget): Promise<void>;
  interrupt(): Promise<InterruptReceipt>;
  /** The host has checked that the response is JSON. The adapter parses its shape. */
  respond(requestId: string, response: JsonValue | undefined): Promise<void>;
  disconnect(): Promise<void>;
  /**
   * Resolves when the native process or connection ends by itself. The host then closes the
   * session with session.closed { native_exited }.
   */
  readonly closed?: Promise<void>;
}

/** The host lifts injected Promise adapters once, at the package boundary. */
export interface SessionAdapter {
  readonly capabilities: AdapterCapabilities;
  readonly nativeSessionId: string;
  turn(input: TurnInput, options: TurnOptions): Lifecycle<TurnResult>;
  steer?(input: { inputId: string; text: string; submissionId?: string }): Lifecycle<void>;
  compact?(): Lifecycle<void>;
  inspect?(): Lifecycle<HarnessSessionInspection>;
  cancelWork?(target: HarnessCancellationTarget): Lifecycle<void>;
  interrupt(): Lifecycle<InterruptReceipt>;
  respond(requestId: string, response: JsonValue | undefined): Lifecycle<void>;
  disconnect(): Lifecycle<void>;
  readonly closed?: Lifecycle<void>;
}
