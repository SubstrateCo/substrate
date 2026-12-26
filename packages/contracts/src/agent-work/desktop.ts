import type { AgentWorkMethods } from "./ipc.ts";

export const agentWorkChangeChannel = "substrate:agent-work:change";
/** The most events one turnEvents call returns. A full page means more may follow. */
export const turnEventsPageSize = 1000;
/** Home desktops delete a turn's local steps this long after it finished. */
export const turnTranscriptRetentionMs = 90 * 24 * 60 * 60_000;

/**
 * One attempt of a server turn that this desktop ran: the input it sent the harness. The
 * server's turn summary has everything else.
 */
export interface AgentTurnRunView {
  turnId: string;
  attempt: number;
  sessionId: string;
  userAgentId: string;
  /** The local epoch of the native session the attempt ran in. */
  epoch: number;
  /** Transcript events of this attempt. The envelope and prefix stay in the local store. */
  eventCount: number;
  createdAt: string;
}

/** An agent whose home is this desktop, while agent work runs here. */
export interface AgentHomedHere {
  userAgentId: string;
  /** Server turns this desktop runs for the agent now. */
  liveTurnIds: string[];
}

/** A hint that local transcripts or homed agents changed. It carries IDs only. */
export interface AgentWorkChange {
  userAgentId?: string;
  turnId?: string;
}

export interface UsageRow {
  bucket: number;
  userAgentId: string;
  harness: string | null;
  model: string | null;
  turns: number;
  pricedTurns: number;
  costUsd: number;
  tokens: number | null;
  input: number | null;
  output: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
  reasoning: number | null;
}

export interface UsageReport {
  buckets: number[];
  rows: UsageRow[];
}

/** Main derives the account and organization for every call, like the harness bridge. */
export interface AgentWorkAPI extends AgentWorkMethods {
  onChange(callback: (change: AgentWorkChange) => void): () => void;
}
