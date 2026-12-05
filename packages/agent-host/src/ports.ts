import type { AgentWorkStore } from "@substrate/client-storage/agent-work";
import type {
  AgentRequestDelivery,
  AgentRequestStatus,
  AgentSourcesResult,
  CloseRequestStatus,
  openRequestInput,
  TurnStatus,
} from "@substrate/contracts/agent-work";
import type {
  hostFinishInput,
  HostFinishResult,
  hostProgressInput,
  hostRecoverInput,
  HostReconcileInput,
  HostReconcileResult,
  HostReceiptInput,
  hostRetryLaterInput,
  hostRetryLaterResult,
  hostStartInput,
  hostSubmitItemInput,
  hostSubmitReflectInput,
  InputReceipt,
  RecoveryDecision,
} from "@substrate/contracts/agent-work/control";
import type { AgentWorkChange } from "@substrate/contracts/agent-work/desktop";
import type { AgentOptionalAppId } from "@substrate/contracts/agents";
import type { AppId } from "@substrate/contracts/apps";
import type {
  HarnessCommand,
  HarnessCommandResult,
  harnessKinds,
} from "@substrate/contracts/harness-runtime";

import type { AgentRequestState, ThreadMessage } from "./server/agent-work-server.ts";
import type { z } from "zod";

type Body<T> = Omit<T, "organizationId" | "installationId">;
export type HostFinish = Body<z.input<typeof hostFinishInput>>;
export type HostProgress = Body<z.input<typeof hostProgressInput>>;
export type SteerReport = Extract<InputReceipt, { kind: "item" }>["result"];

export interface HostApi {
  reconcile(organizationId: string, input: Body<HostReconcileInput>): Promise<HostReconcileResult>;
  start(
    organizationId: string,
    turnId: string,
    input: Body<z.output<typeof hostStartInput>>,
  ): Promise<TurnStatus>;
  progress(organizationId: string, turnId: string, input: HostProgress): Promise<TurnStatus>;
  finish(organizationId: string, turnId: string, input: HostFinish): Promise<HostFinishResult>;
  retryLater(
    organizationId: string,
    turnId: string,
    input: Body<z.input<typeof hostRetryLaterInput>>,
  ): Promise<z.output<typeof hostRetryLaterResult>["result"]>;
  recover(
    organizationId: string,
    turnId: string,
    input: Body<z.input<typeof hostRecoverInput>>,
  ): Promise<RecoveryDecision>;
  receipt(organizationId: string, input: Body<HostReceiptInput>): Promise<void>;
  /** Submits the epoch handoff of a session. Returns whether a new item was created. */
  submitEpoch(
    organizationId: string,
    input: Omit<Body<z.input<typeof hostSubmitItemInput>>, "source">,
  ): Promise<boolean>;
  submitReflect(
    organizationId: string,
    input: Body<z.input<typeof hostSubmitReflectInput>>,
  ): Promise<boolean>;
}

export interface CatalogAgent {
  id: string;
  /** The one organization the agent works in. */
  organizationId: string;
  name: string;
  harness: (typeof harnessKinds)[number];
  enabled: boolean;
  /** Enabled apps whose Substrate skill and tools the agent does not get. */
  disabledApps: AgentOptionalAppId[];
  /** The agent's home device is this host. Only home agents run here. */
  home: boolean;
}

export interface AgentWorkServer {
  register(input: { name: string; platform: string }): Promise<void>;
  /** Marks this device as seen and renews the leases of its live turns. */
  heartbeat(): Promise<void>;
  catalog(): Promise<CatalogAgent[]>;
  sources(organizationId: string, messageIds: string[]): Promise<AgentSourcesResult>;
  threadMessages(
    organizationId: string,
    conversationId: string,
    threadId: string,
    beforeMessageId?: string,
  ): Promise<ThreadMessage[]>;
  openRequest(
    input: Omit<z.input<typeof openRequestInput>, "installationId">,
  ): Promise<{ id: string; status: AgentRequestStatus }>;
  closeRequest(
    organizationId: string,
    requestId: string,
    status: CloseRequestStatus,
  ): Promise<void>;
  requestAnswers(organizationId: string): Promise<AgentRequestDelivery[]>;
  requestStatus(organizationId: string, requestId: string): Promise<AgentRequestState>;
}

/** The harness controller, as the runtime uses it. The host checks account and organization. */
export interface HarnessPort {
  /** Writes current agent folders before sessions open. */
  synchronize(): Promise<void>;
  /** The controller parses each result before it returns it. */
  execute<C extends HarnessCommand>(command: C): Promise<HarnessCommandResult<C>>;
  /**
   * Interrupts and closes every native session of the organization, also when the controller
   * already verified another one. Each live turn ends, then its session.closed event follows.
   */
  closeOrganization(organizationId: string): Promise<void>;
}

export type HostStore = Pick<
  AgentWorkStore,
  | "nativeSessions"
  | "turnRuns"
  | "events"
  | "handoffs"
  | "mcpConnections"
  | "workspaces"
  | "memories"
  | "memoryReflections"
>;

export interface AgentDirectory {
  get(userAgentId: string): Promise<CatalogAgent | undefined>;
  all(): Promise<CatalogAgent[]>;
  /** The next read fetches the catalog again. */
  invalidate(): void;
}

export interface HostCapabilities {
  enabledApps?(): Promise<readonly AppId[]>;
}

export interface Clock {
  now(): number;
}

export interface RuntimeTimers {
  every(callback: () => void, milliseconds: number): () => void;
  later(callback: () => void, milliseconds: number): () => void;
}

export interface Logger {
  log(message: string): void;
}

export interface ChangeSink {
  notify(change: AgentWorkChange): void;
}

export interface HostHints {
  /** An agent-work hint: a burst within the hint window runs one cycle. */
  hint(): void;
  /** A reconnect, or a session or app change: run the cycle and deliver answers at once. */
  sync(): Promise<void>;
  /** Agents changed, or hints may have been missed: the next turn synchronizes the harness. */
  agentsChanged(): void;
}
