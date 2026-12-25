import type { HarnessKind, Usage } from "@substrate/contracts/harness-runtime";

import { toolCallLabel } from "../adapters/tool-label.ts";
import type { AcpConfigOption, AcpConfigSelectValue } from "./api.ts";
import type { AcpPromptResult, AcpUpdate } from "./driver.ts";
import { progressSummary } from "./progress.ts";
import type { SessionConfigOption as SessionConfigOptionV2 } from "@agentclientprotocol/sdk/experimental/v2/unstable";
import type { PromptResponse, SessionConfigOption } from "@agentclientprotocol/sdk/unstable";
import { z } from "zod";

const tokenCount = z.number().nonnegative().optional();
const modelRow = z.object({
  model: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .refine((value) => value !== "default"),
  token_count: z.object({
    totalTokens: tokenCount,
    inputTokens: tokenCount,
    outputTokens: tokenCount,
    cachedInputTokens: tokenCount,
    cachedWriteTokens: tokenCount,
    cacheWriteInputTokens: tokenCount,
    reasoningOutputTokens: tokenCount,
  }),
});
const modelMetadata = z.object({
  quota: z.object({ model_usage: z.array(z.unknown()) }),
});

export function configOption(
  id: string,
  option: SessionConfigOption | Extract<SessionConfigOptionV2, { type: "boolean" | "select" }>,
): AcpConfigOption {
  const result: AcpConfigOption = {
    id,
    name: option.name,
    type: option.type,
    currentValue: option.currentValue,
    values:
      option.type === "boolean"
        ? []
        : option.options
            .flatMap((entry) => ("options" in entry ? entry.options : [entry]))
            .map((entry) => {
              const value: AcpConfigSelectValue = { value: entry.value, name: entry.name };
              if (entry.description) value.description = entry.description;
              return value;
            }),
  };
  if (option.category) result.category = option.category;
  return result;
}

export function promptResult(response: {
  stopReason: string;
  usage?: PromptResponse["usage"];
  _meta?: unknown;
}): AcpPromptResult {
  const result: AcpPromptResult = { stopReason: response.stopReason };
  const usage = response.usage;
  if (usage) {
    result.usage = {
      totalTokens: usage.totalTokens,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
    };
    if (usage.cachedReadTokens != null) result.usage.cachedInputTokens = usage.cachedReadTokens;
    if (usage.cachedWriteTokens != null) result.usage.cachedWriteTokens = usage.cachedWriteTokens;
    if (usage.thoughtTokens != null) result.usage.reasoningTokens = usage.thoughtTokens;
  }
  const metadata = modelMetadata.safeParse(response._meta);
  if (metadata.success) {
    const rows: NonNullable<Usage["modelUsage"]> = [];
    for (const value of metadata.data.quota.model_usage) {
      const parsed = modelRow.safeParse(value);
      if (!parsed.success) continue;
      const { model, token_count: counts } = parsed.data;
      const row: (typeof rows)[number] = { model };
      for (const key of [
        "totalTokens",
        "inputTokens",
        "outputTokens",
        "cachedInputTokens",
      ] as const)
        if (counts[key] !== undefined) row[key] = counts[key];
      const writes = counts.cachedWriteTokens ?? counts.cacheWriteInputTokens;
      if (writes !== undefined) row.cachedWriteTokens = writes;
      if (counts.reasoningOutputTokens !== undefined)
        row.reasoningTokens = counts.reasoningOutputTokens;
      rows.push(row);
    }
    if (rows.length) {
      result.usage ??= {};
      result.usage.modelUsage = rows;
      if (rows.length === 1) result.usage.model = rows[0]!.model;
    }
  }
  return result;
}

export function normalizePromptUsage(usage: Usage | undefined, harness: HarnessKind) {
  if (!usage) return;
  // T3 Code's TurnTokenUsage: cache is part of input, reasoning is part of output.
  // All four ACP peers split out reads. Only agy already includes writes in input.
  const normalized = { ...usage };
  if (usage.inputTokens !== undefined) {
    const reads = usage.cachedInputTokens ?? 0;
    const writes = harness === "antigravity" ? 0 : (usage.cachedWriteTokens ?? 0);
    normalized.inputTokens = usage.inputTokens + reads + writes;
    if (harness === "antigravity" && usage.cachedWriteTokens !== undefined)
      normalized.cachedWriteTokens = Math.min(usage.cachedWriteTokens, usage.inputTokens);
  }
  // OpenCode 2.5.1 acp/translate.ts sends visible output and reasoning separately.
  if (usage.outputTokens !== undefined && usage.reasoningTokens !== undefined) {
    if (harness === "opencode")
      normalized.outputTokens = usage.outputTokens + usage.reasoningTokens;
    else normalized.reasoningTokens = Math.min(usage.reasoningTokens, usage.outputTokens);
  }
  return normalized;
}

const childId = (sessionId: string, kind: string, id: string) =>
  `acp:child:${JSON.stringify([sessionId, kind, id])}`;

const childState = z.object({
  state: z.string(),
  stopReason: z.string().nullish().catch(undefined),
  background: z.array(z.unknown()).nullish().catch(undefined),
});

/** Only display metadata and work state cross the child-session boundary. */
export class ChildProgress {
  private readonly titles = new Map<string, string>();

  association(update: {
    sessionId: string;
    title?: string | null;
    state?: { state: string } | null;
  }): AcpUpdate {
    if (update.title !== undefined) {
      if (update.title) this.titles.set(update.sessionId, progressSummary(update.title));
      else this.titles.delete(update.sessionId);
    }
    const progress: Extract<AcpUpdate, { type: "tool" }> = {
      type: "tool",
      toolCallId: childId(update.sessionId, "session", update.sessionId),
      created: false,
      kind: "subagent",
      title: this.title(update.sessionId),
    };
    const parsed = childState.safeParse(update.state);
    const state = parsed.success ? parsed.data : undefined;
    if (update.state === null) progress.status = "pending";
    else if (state?.state === "running" || (state?.state === "idle" && state.background?.length))
      progress.status = "in_progress";
    else if (state?.state === "requires_action") progress.status = "paused";
    else if (state?.state === "unknown") progress.status = "pending";
    else if (state?.state === "idle") {
      if (state.stopReason === "end_turn") progress.status = "completed";
      else if (state.stopReason === "cancelled") progress.status = "cancelled";
      else if (state.stopReason === "error") progress.status = "failed";
      else progress.status = "paused";
    }
    return progress;
  }

  update(sessionId: string, update: AcpUpdate | undefined): AcpUpdate | undefined {
    if (update?.type === "tool") {
      const progress: Extract<AcpUpdate, { type: "tool" }> = {
        type: "tool",
        toolCallId: childId(sessionId, "tool", update.toolCallId),
        created: update.created,
        // Keep attribution intact when the transcript derives the display label.
        kind: "other",
        title: `${this.title(sessionId)} · ${toolCallLabel({ kind: update.kind ?? undefined, input: {} })}`,
      };
      if (update.status) progress.status = update.status;
      return progress;
    }
    if (update?.type === "plan") {
      const plan = { ...update.plan, id: childId(sessionId, "plan", update.plan.id) };
      if (plan.steps.length || plan.summary)
        plan.summary = `${this.title(sessionId)}${plan.summary ? ` · ${plan.summary}` : ""}`;
      return { type: "plan", plan };
    }
    return undefined;
  }

  private title(sessionId: string) {
    const title = this.titles.get(sessionId);
    return title ? `Subagent · ${title}` : `Subagent · ${progressSummary(sessionId)}`;
  }
}
