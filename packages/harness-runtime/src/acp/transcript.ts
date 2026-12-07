import type { HarnessEventBody, Usage } from "@substrate/contracts/harness-runtime";

import { callsHostTool, toolCallLabel, toolInput, type ToolCall } from "../adapters/tool-label.ts";
import type { AdapterContext, EventScope } from "../adapters/types.ts";
import type { AcpOutput } from "./driver.ts";

interface ToolState {
  call: ToolCall;
  target?: string | null;
  shown?: string;
  finished?: boolean;
}

/** Maps normalized ACP output to the harness's append-only transcript. */
export class AcpTranscript {
  private readonly toolCalls = new Map<string, ToolState>();
  private text = "";
  private messageId: string | undefined;

  constructor(
    private readonly context: Pick<AdapterContext, "emit" | "mcpServers" | "hostTools">,
    private readonly scope: () => EventScope,
  ) {}

  flush() {
    if (this.text.trim()) this.context.emit({ type: "text", text: this.text }, this.scope());
    this.text = "";
  }

  update(update: AcpOutput) {
    switch (update.type) {
      case "text":
        if (update.messageId !== this.messageId) {
          this.flush();
          this.messageId = update.messageId;
        }
        this.text += update.text;
        return;
      case "tool":
        this.flush();
        this.tool(update);
        return;
      case "plan":
        this.flush();
        this.context.emit({ type: "plan.updated", plan: update.plan }, this.scope());
        return;
      case "usage": {
        const usage: Usage = { contextUsed: update.used, contextWindow: update.size };
        this.context.emit({ type: "usage.updated", usage }, this.scope());
        return;
      }
      case "compaction":
        if (update.status === "completed") {
          this.flush();
          this.context.emit({ type: "compaction" }, this.scope());
        }
        return;
      case "notice":
        this.flush();
        this.context.emit(
          { type: "notice", severity: update.severity, message: update.message },
          this.scope(),
        );
        return;
    }
  }

  private tool(update: Extract<AcpOutput, { type: "tool" }>) {
    const created = !this.toolCalls.has(update.toolCallId);
    const state: ToolState = this.toolCalls.get(update.toolCallId) ?? { call: { input: {} } };
    const { call } = state;
    if (update.rawInput !== undefined) call.input = toolInput.parse(update.rawInput);
    if (update.target !== undefined) state.target = update.target;
    if (update.name !== undefined) call.name = update.name ?? undefined;
    if (update.title !== undefined) call.title = update.title ?? undefined;
    if (update.kind !== undefined) call.kind = update.kind ?? undefined;
    this.toolCalls.set(update.toolCallId, state);
    const title = toolCallLabel(
      { ...call, input: { ...call.input, path: call.input.path ?? state.target ?? undefined } },
      (this.context.mcpServers ?? []).map((server) => server.name),
      this.context.hostTools,
    );
    if (created) {
      const started: Extract<HarnessEventBody, { type: "item.started" }> = {
        type: "item.started",
        itemId: update.toolCallId,
        itemType: call.kind ?? "tool",
        title,
      };
      if (callsHostTool(call, this.context.hostTools)) started.hostTool = true;
      this.context.emit(started, this.scope());
    }
    const progress: Extract<HarnessEventBody, { type: "item.updated" }> = {
      type: "item.updated",
      itemId: update.toolCallId,
      itemType: call.kind ?? "tool",
      title,
    };
    if (update.status) progress.status = update.status;
    if (update.summary !== undefined) progress.summary = update.summary;
    const shown = JSON.stringify(progress);
    if (shown !== state.shown) {
      state.shown = shown;
      this.context.emit(progress, this.scope());
    }
    if (
      (update.status === "completed" ||
        update.status === "failed" ||
        update.status === "cancelled") &&
      !state.finished
    ) {
      state.finished = true;
      this.context.emit(
        { type: "item.completed", itemId: update.toolCallId, status: update.status },
        this.scope(),
      );
    }
  }
}
