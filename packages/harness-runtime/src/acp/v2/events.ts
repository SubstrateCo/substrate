import type { HarnessError } from "../../errors.ts";
import type { AcpConfigOption, AcpConfigSelectValue } from "../api.ts";
import { diagnosticLog, type AcpDiagnosticLog } from "../connection/diagnostics.ts";
import type { AcpPromptResult, AcpUpdate } from "../driver.ts";
import {
  noticeUpdate,
  progressMaxCharacters,
  progressPlan,
  progressSummary,
  toolSummary,
  toolText,
} from "../progress.ts";
import { requestError } from "../requests/request-errors.ts";
import {
  AvailableCommand,
  ContentBlock,
  IdleStateUpdate,
  SessionConfigOption,
  SessionUpdate,
  type IdleStateUpdate as IdleState,
  type ToolCallStatus,
} from "@agentclientprotocol/sdk/experimental/v2/unstable";

const summaryBufferMaxCharacters = progressMaxCharacters + 1;

/**
 * Flattens grouped select values. Custom and future option types are skipped: the client
 * cannot set them (SessionConfigOption, dist/v2/unstable/schema/types.gen.d.ts:3054-3078).
 */
export function configOptionsV2(options: SessionConfigOption[] | null | undefined) {
  const flattened: AcpConfigOption[] = [];
  for (const option of options ?? []) {
    let entry: AcpConfigOption;
    if (SessionConfigOption.isBoolean(option))
      entry = {
        id: option.configId,
        name: option.name,
        type: "boolean",
        currentValue: option.currentValue,
        values: [],
      };
    else if (SessionConfigOption.isSelect(option))
      entry = {
        id: option.configId,
        name: option.name,
        type: "select",
        currentValue: option.currentValue,
        values: option.options
          .flatMap((value) => ("groupId" in value ? value.options : [value]))
          .map((value) => {
            const mapped: AcpConfigSelectValue = { value: value.value, name: value.name };
            if (value.description) mapped.description = value.description;
            return mapped;
          }),
      };
    else continue;
    if (option.category) entry.category = option.category;
    flattened.push(entry);
  }
  return flattened;
}

/** Slash commands only: skills and custom command types are not invoked as /name. */
export function commandNamesV2(commands: AvailableCommand[] | null | undefined) {
  return (commands ?? []).filter(AvailableCommand.isCommand).map((command) => command.name);
}

export function stopResultV2(idle: IdleState): AcpPromptResult | HarnessError {
  if (IdleStateUpdate.isError(idle))
    return requestError(idle.error, idle.error?.message ?? "The agent turn failed.");
  // An omitted or null stop reason still means idle (types.gen.d.ts:4009-4011).
  const result: AcpPromptResult = { stopReason: idle.stopReason ?? "unknown" };
  const usage = idle.usage;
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
  return result;
}

/** Child output is progress only; never reduce it through the parent's message buffer. */
export function childUpdateV2(update: SessionUpdate): AcpUpdate | undefined {
  if (SessionUpdate.isToolCallUpdate(update))
    return {
      type: "tool",
      toolCallId: update.toolCallId,
      created: false,
      kind: update.kind,
      status: update.status === null ? "pending" : toolStatus(update.status),
    };
  if (SessionUpdate.isPlanUpdate(update)) {
    const plan = progressPlan(update.plan);
    return plan ? { type: "plan", plan } : undefined;
  }
  if (SessionUpdate.isPlanRemoved(update))
    return { type: "plan", plan: { id: update.planId, steps: [] } };
  return undefined;
}

const blockText = (block: ContentBlock) => (ContentBlock.isText(block) ? block.text : "");

/** v2 adds cancelled and paused, and the enum is open (types.gen.d.ts:239). */
function toolStatus(status: ToolCallStatus | null | undefined): ToolProgress | undefined {
  switch (status) {
    case "pending":
    case "in_progress":
    case "completed":
    case "failed":
    case "cancelled":
    case "paused":
      return status;
    case null:
    case undefined:
    default:
      return undefined;
  }
}

/**
 * Reduces one session's v2 updates to append-only client updates. v2 updates are upserts by
 * ID: an omitted field is unchanged and null clears it. The client keeps no history, so a
 * replaced message emits only text that extends what it already got; other rewrites are
 * dropped. state_update is not reduced here: the driver owns turn state.
 */
export class SessionUpdatesV2 {
  private readonly log;
  private readonly messages = new Map<string, string>();
  private readonly tools = new Set<string>();
  private readonly summaries = new Map<string, string>();
  private readonly usage: Extract<AcpUpdate, { type: "usage" }> = { type: "usage" };
  private readonly compactions = new Map<string, Extract<AcpUpdate, { type: "compaction" }>>();

  constructor(log?: AcpDiagnosticLog) {
    this.log = diagnosticLog(log);
  }

  reduce(update: SessionUpdate): AcpUpdate | undefined {
    if (SessionUpdate.isAgentMessageChunk(update)) {
      const text = blockText(update.content);
      this.messages.set(update.messageId, (this.messages.get(update.messageId) ?? "") + text);
      return text ? { type: "text", text, messageId: update.messageId } : undefined;
    }
    if (SessionUpdate.isAgentMessage(update)) {
      if (update.content === undefined) return undefined;
      const next = (update.content ?? []).map(blockText).join("");
      const shown = this.messages.get(update.messageId) ?? "";
      this.messages.set(update.messageId, next);
      if (!next.startsWith(shown)) {
        this.log("acp.message.rewrite-dropped", {
          level: "warn",
          previousLength: shown.length,
          nextLength: next.length,
        });
        return undefined;
      }
      if (next === shown) return undefined;
      return { type: "text", text: next.slice(shown.length), messageId: update.messageId };
    }
    if (SessionUpdate.isToolCallUpdate(update)) {
      const created = !this.tools.has(update.toolCallId);
      const tool: Extract<AcpUpdate, { type: "tool" }> = {
        type: "tool",
        toolCallId: update.toolCallId,
        created,
      };
      if (update.title !== undefined) tool.title = update.title;
      if (update.kind !== undefined) tool.kind = update.kind;
      if (update.name !== undefined) tool.name = update.name;
      if (update.rawInput !== undefined) tool.rawInput = update.rawInput;
      const summary = toolSummary(update.content);
      if (summary !== undefined) {
        tool.summary = summary;
        this.summaries.set(
          update.toolCallId,
          toolText(update.content).slice(0, summaryBufferMaxCharacters),
        );
      }
      if (update.locations !== undefined) tool.target = update.locations?.[0]?.path ?? null;
      const status =
        update.status === null || (created && update.status === undefined)
          ? "pending"
          : toolStatus(update.status);
      if (status) tool.status = status;
      this.tools.add(update.toolCallId);
      return tool;
    }
    if (SessionUpdate.isToolCallContentChunk(update)) {
      const text = toolText([update.content]);
      if (!text) return undefined;
      const previous = this.summaries.get(update.toolCallId) ?? "";
      const next = (previous + text).slice(0, summaryBufferMaxCharacters);
      this.summaries.set(update.toolCallId, next);
      const summary = progressSummary(next);
      if (!summary || summary === progressSummary(previous)) return undefined;
      return { type: "tool", toolCallId: update.toolCallId, created: false, summary };
    }
    if (SessionUpdate.isPlanUpdate(update)) {
      const plan = progressPlan(update.plan);
      return plan ? { type: "plan", plan } : undefined;
    }
    if (SessionUpdate.isPlanRemoved(update))
      return { type: "plan", plan: { id: update.planId, steps: [] } };
    if (SessionUpdate.isUsageUpdate(update)) {
      if (update.used === undefined && update.size === undefined) return undefined;
      for (const key of ["used", "size"] as const) {
        const value = update[key];
        if (value === null) delete this.usage[key];
        else if (value !== undefined) this.usage[key] = value;
      }
      return { ...this.usage };
    }
    if (SessionUpdate.isCompactionUpdate(update)) {
      const { compactionId, status, error } = update;
      const previous = this.compactions.get(compactionId);
      if (previous && status === undefined && error === undefined) return undefined;
      const next = {
        type: "compaction" as const,
        compactionId,
        status: "in_progress",
        ...previous,
      };
      if (status !== undefined) next.status = status ?? "in_progress";
      if (error !== undefined) next.error = error;
      this.compactions.set(compactionId, next);
      return next;
    }
    if (SessionUpdate.isNotice(update)) return noticeUpdate(update);
    if (SessionUpdate.isAvailableCommandsUpdate(update))
      return { type: "commands", names: commandNamesV2(update.availableCommands) };
    if (SessionUpdate.isConfigOptionUpdate(update))
      return { type: "config", options: configOptionsV2(update.configOptions) };
    return undefined;
  }

  endTurn() {
    this.messages.clear();
    this.summaries.clear();
  }
}
import type { ToolProgress } from "@substrate/contracts/harness-runtime";
