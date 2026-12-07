import type {
  AgentRequestKind,
  TurnEventView,
  TurnOutputView,
} from "@substrate/contracts/agent-work";
import { turnTranscriptRetentionMs } from "@substrate/contracts/agent-work/desktop";
import type { HarnessPlan, ToolProgress } from "@substrate/contracts/harness-runtime";

import { transcriptNotice } from "../status";

type StepState = "done" | "current" | "error" | "interrupted" | "pending" | "paused" | "cancelled";

const toolStates: Record<ToolProgress, StepState> = {
  pending: "pending",
  in_progress: "current",
  paused: "paused",
  completed: "done",
  failed: "error",
  cancelled: "cancelled",
};

const unfinished = (state: StepState) =>
  state === "current" || state === "pending" || state === "paused";

export type TranscriptEntry =
  | { type: "text"; key: string; text: string }
  | {
      type: "step";
      key: string;
      text: string;
      state: StepState;
      toolKind?: string;
      startedAt?: string;
      durationMs?: number;
      summary?: string;
    }
  | { type: "plan"; key: string; plan: HarnessPlan }
  | { type: "request"; key: string; requestId: string; kind: AgentRequestKind }
  | { type: "output"; key: string; output: TurnOutputView }
  | { type: "input"; key: string }
  | { type: "note"; key: string; text: string }
  | { type: "error"; key: string; text: string }
  | { type: "attempt"; key: string; attempt: number };

export function transcriptEntries(
  events: readonly TurnEventView[],
  working: boolean,
): TranscriptEntry[] {
  const entries: TranscriptEntry[] = [];
  const tools = new Map<string, Extract<TranscriptEntry, { type: "step" }>>();
  const plans = new Map<string, Extract<TranscriptEntry, { type: "plan" }>>();
  let attempt = events[0]?.attempt ?? 1;
  for (const event of events) {
    const key = `${event.attempt}:${event.seq}`;
    if (event.attempt !== attempt) {
      attempt = event.attempt;
      entries.push({ type: "attempt", key: `a${key}`, attempt });
      for (const step of tools.values()) if (unfinished(step.state)) step.state = "interrupted";
      tools.clear();
      plans.clear();
    }
    switch (event.kind) {
      case "text":
        entries.push({ type: "text", key, text: event.data.text });
        break;
      case "activity":
        entries.push({ type: "step", key, text: event.data.text, state: "done" });
        break;
      case "tool_started": {
        const step: Extract<TranscriptEntry, { type: "step" }> = {
          type: "step",
          key,
          text: event.data.title,
          state: event.itemId ? "current" : "done",
          toolKind: event.data.itemType,
          startedAt: event.createdAt,
        };
        entries.push(step);
        if (event.itemId) tools.set(event.itemId, step);
        break;
      }
      case "tool_completed": {
        const step = event.itemId ? tools.get(event.itemId) : undefined;
        if (step) {
          step.state = toolStates[event.data.status];
          const duration = Date.parse(event.createdAt) - Date.parse(step.startedAt ?? "");
          if (Number.isFinite(duration) && duration >= 0) step.durationMs = duration;
        }
        break;
      }
      case "tool_updated": {
        const step = event.itemId ? tools.get(event.itemId) : undefined;
        if (step) {
          step.text = event.data.title;
          step.toolKind = event.data.itemType;
          if (event.data.status) step.state = toolStates[event.data.status];
          if (event.data.summary !== undefined) step.summary = event.data.summary ?? undefined;
        }
        break;
      }
      case "plan": {
        const previous = plans.get(event.data.plan.id);
        if (previous) previous.plan = event.data.plan;
        else {
          const entry: Extract<TranscriptEntry, { type: "plan" }> = {
            type: "plan",
            key,
            plan: event.data.plan,
          };
          plans.set(entry.plan.id, entry);
          entries.push(entry);
        }
        break;
      }
      case "request":
        entries.push({
          type: "request",
          key,
          requestId: event.data.requestId,
          kind: event.data.kind,
        });
        break;
      case "output":
        entries.push({ type: "output", key, output: event.data });
        break;
      case "input_consumed":
        entries.push({ type: "input", key });
        break;
      case "note":
        entries.push({ type: "note", key, text: event.data.text });
        break;
      case "error":
        entries.push({ type: "error", key, text: event.data.message });
        break;
      case "turn_started":
      case "turn_finished":
      case "request_resolved":
      case "input_submitted":
      case "usage":
        break;
    }
  }
  if (!working)
    for (const step of tools.values()) if (unfinished(step.state)) step.state = "interrupted";
  return entries.filter(
    (entry) => entry.type !== "plan" || entry.plan.steps.length > 0 || !!entry.plan.summary,
  );
}

export type TranscriptGroup =
  | Exclude<TranscriptEntry, { type: "step" }>
  | { type: "tools"; key: string; steps: Extract<TranscriptEntry, { type: "step" }>[] };

/** Group only adjacent tool activity, preserving messages, requests and attempt boundaries. */
export function groupTranscriptEntries(entries: readonly TranscriptEntry[]): TranscriptGroup[] {
  const groups: TranscriptGroup[] = [];
  for (const entry of entries) {
    if (entry.type !== "step") {
      groups.push(entry);
      continue;
    }
    const previous = groups.at(-1);
    if (previous?.type === "tools") previous.steps.push(entry);
    else groups.push({ type: "tools", key: entry.key, steps: [entry] });
  }
  return groups;
}

export type TranscriptBodyState =
  | { kind: "unavailable"; reason: string }
  | { kind: "elsewhere"; notice: string }
  | { kind: "removed" }
  | { kind: "timeline" }
  | { kind: "loading" }
  | { kind: "error"; error: Error };

export function transcriptBody({
  unavailable,
  device,
  turn,
  local,
  events,
  error,
  now,
}: {
  unavailable?: string;
  device?: string;
  /** finishedAt: when the turn ended, if it did. Desktops delete older steps after a while. */
  turn: { loading: boolean; loaded: boolean; finishedAt?: string | null };
  local: boolean | undefined;
  events: { loaded: boolean; pending: boolean };
  error: Error | null;
  now?: number;
}): TranscriptBodyState {
  if (unavailable) return { kind: "unavailable", reason: unavailable };
  if (turn.loaded && events.loaded) return { kind: "timeline" };
  const removed =
    !!turn.finishedAt &&
    (now ?? Date.now()) - Date.parse(turn.finishedAt) > turnTranscriptRetentionMs;
  // A desktop keeps a turn's steps for a limited time; a read still under way may find some.
  if (removed && local !== undefined && !(local && events.pending)) return { kind: "removed" };
  if (local === false) return { kind: "elsewhere", notice: transcriptNotice(device) };
  if (turn.loading || (turn.loaded && (local === undefined || events.pending)))
    return { kind: "loading" };
  if (error) return { kind: "error", error };
  return { kind: "loading" };
}
