import type { AcpConfigOption, AcpConfigSelectValue } from "../api.ts";
import type { AcpUpdate } from "../driver.ts";
import { noticeUpdate, progressPlan, toolSummary } from "../progress.ts";
import { antigravityChildSessionId } from "./antigravity-children.ts";
import type { SessionConfigOption, SessionUpdate } from "@agentclientprotocol/sdk/unstable";

export function configOptionsV1(options: SessionConfigOption[] | null | undefined) {
  return (options ?? []).map((option): AcpConfigOption => {
    const values: AcpConfigSelectValue[] =
      option.type === "boolean"
        ? []
        : option.options
            .flatMap((entry) => ("group" in entry ? entry.options : [entry]))
            .map((entry) => {
              const value: AcpConfigSelectValue = { value: entry.value, name: entry.name };
              if (entry.description) value.description = entry.description;
              return value;
            });
    const flattened: AcpConfigOption = {
      id: option.id,
      name: option.name,
      type: option.type,
      currentValue: option.currentValue,
      values,
    };
    if (option.category) flattened.category = option.category;
    return flattened;
  });
}

export function updateV1(update: SessionUpdate): AcpUpdate | undefined {
  switch (update.sessionUpdate) {
    case "agent_message_chunk": {
      if (update.content.type !== "text") return undefined;
      const text: Extract<AcpUpdate, { type: "text" }> = {
        type: "text",
        text: update.content.text,
      };
      if (update.messageId) text.messageId = update.messageId;
      return text;
    }
    case "tool_call":
    case "tool_call_update": {
      const tool: Extract<AcpUpdate, { type: "tool" }> = {
        type: "tool",
        toolCallId: update.toolCallId,
        created: update.sessionUpdate === "tool_call",
      };
      if (update.title) tool.title = update.title;
      if (update.kind) tool.kind = update.kind;
      if (update.name) tool.name = update.name;
      if (update.rawInput !== undefined && update.rawInput !== null)
        tool.rawInput = update.rawInput;
      if (update.status) tool.status = update.status;
      const summary = toolSummary(update.content ?? undefined);
      if (summary !== undefined) tool.summary = summary;
      if (update.locations) tool.target = update.locations[0]?.path ?? null;
      return tool;
    }
    case "usage_update":
      return { type: "usage", used: update.used, size: update.size };
    case "compaction_update":
      return {
        type: "compaction",
        compactionId: update.compactionId,
        status: update.status,
        error: update.error,
      };
    case "available_commands_update":
      return { type: "commands", names: update.availableCommands.map((command) => command.name) };
    case "config_option_update":
      return { type: "config", options: configOptionsV1(update.configOptions) };
    case "user_message_chunk":
    case "agent_thought_chunk":
      return undefined;
    case "plan":
      return {
        type: "plan",
        plan: progressPlan({ type: "items", planId: "default", entries: update.entries })!,
      };
    case "plan_update": {
      const plan = progressPlan(update.plan);
      return plan ? { type: "plan", plan } : undefined;
    }
    case "plan_removed":
      return { type: "plan", plan: { id: update.planId, steps: [] } };
    case "notice":
      return noticeUpdate(update);
    case "current_mode_update":
    case "session_info_update":
    case "session_rewound":
    case "compaction_summary_chunk":
    case "prompt_suggestions_update":
    case "cursor_update":
    case "subagent_update":
    case "session_message":
    case "session_message_chunk":
      return undefined;
  }
}

/** Child messages, tool arguments/results, paths and metadata are not parent output. */
export function childUpdateV1(update: SessionUpdate): AcpUpdate | undefined {
  if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update")
    return {
      type: "tool",
      toolCallId: update.toolCallId,
      created: update.sessionUpdate === "tool_call",
      kind: update.kind,
      status: update.status ?? undefined,
    };
  if (
    update.sessionUpdate === "plan" ||
    update.sessionUpdate === "plan_update" ||
    update.sessionUpdate === "plan_removed"
  )
    return updateV1(update);
  return undefined;
}

/** Forwarded agy calls use the same read-only projection as ordinary v1 child calls. */
export function antigravityForwardedChildV1(rootSessionId: string, update: SessionUpdate) {
  if (update.sessionUpdate !== "tool_call" && update.sessionUpdate !== "tool_call_update") return;
  const sessionId = antigravityChildSessionId(rootSessionId, update.toolCallId);
  if (!sessionId) return;
  return {
    sessionId,
    progress: childUpdateV1({
      ...update,
      toolCallId: update.toolCallId.slice(sessionId.length + 1),
    }),
  };
}
