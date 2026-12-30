import type {
  AgentRequestKind,
  MemoryEntry,
  MemoryCapacityError,
  MemorySource,
  TurnInterruption,
  TurnSourceMessage,
} from "@substrate/contracts/agent-work";
import type { HostItem, HostSession } from "@substrate/contracts/agent-work/control";
import type { AgentWorkChange } from "@substrate/contracts/agent-work/desktop";
import type {
  AdapterCapabilities,
  HarnessKind,
  TurnKind,
  Usage,
} from "@substrate/contracts/harness-runtime";
import type { EntityType } from "@substrate/contracts/records";

import type {
  AgentDirectory,
  AgentWorkServer,
  Clock,
  HarnessPort,
  HostApi,
  HostCapabilities,
  HostStore,
  Logger,
} from "../ports.ts";
import type { NativeTurn } from "./harness.ts";
import type { AgentMetric } from "./metrics.ts";
import type { RuntimeLane, RuntimeTask } from "./work.ts";
import type { Deferred } from "effect";

export interface RuntimeContext extends HostCapabilities, Clock, Logger {
  organizationId: string;
  store: HostStore;
  server: AgentWorkServer;
  host: HostApi;
  harness: HarnessPort;
  agents: AgentDirectory;
  /** Admission gate owned by the host transport, not by server control. */
  transportAvailable: () => boolean;
  changed(change: AgentWorkChange): void;
  /**
   * Tells the renderer, without a host cycle. Transcript progress names only the turn; the
   * agent's ID also refreshes its memory, so only memory writes name it.
   */
  progressed(change: AgentWorkChange): void;
  recordAgentMetric?(sample: AgentMetric): void;
  later(callback: () => void | RuntimeTask<void>, milliseconds: number): () => void;
}

export type TurnOutput =
  | {
      kind: "message";
      id: string;
      conversationId: string;
      threadId: string | null;
      /** The text the agent published, for the transcript and memory reviews. */
      body?: string;
    }
  | { kind: "record"; entityType: EntityType; id: string }
  | { kind: "request"; id: string; requestKind: Exclude<AgentRequestKind, "permission"> };

export interface LiveTurn {
  native: NativeTurn;
  turnId: string;
  sessionId: string;
  userAgentId: string;
  session: HostSession;
  kind: TurnKind;
  isolated: boolean;
  ownerRecovery: boolean;
  attempt: number;
  generation: number;
  epoch: number;
  harness: HarnessKind;
  handoff: boolean;
  capabilities: AdapterCapabilities;
  /** Connection revisions at open, or null once a change requires a new turn. */
  mcpRevisions: ReadonlyMap<string, number | undefined> | null;
  items: HostItem[];
  steered: Set<string>;
  consumed: Set<string>;
  stillQueued: string[];
  approvals: Map<string, "waiting" | "received">;
  stopping: TurnInterruption | null;
  released: boolean;
  wrappedUp: boolean;
  usage: Usage | null;
  metricStarted?: boolean;
  activity: string | null;
  pendingReport?: {
    cancel: () => void;
    activity?: string;
    usage?: Usage;
    consumed: Set<string>;
  };
  conversationId: string | null;
  threadId: string | null;
  sourceMessages: TurnSourceMessage[];
  ownerInputSources: Map<string, MemorySource[]>;
  outputs: TurnOutput[];
  answeredInPlace: boolean;
  nudged: boolean;
  reflection: {
    through: string;
    entries: MemoryEntry[];
    committed: boolean;
    applied?: number;
    attempted?: boolean;
    capacity?: MemoryCapacityError;
    correctionUsed?: boolean;
    saving?: boolean;
    sources: Map<string, MemorySource[]>;
    private: boolean;
  } | null;
  events: RuntimeLane;
  ended: Deferred.Deferred<void>;
}
