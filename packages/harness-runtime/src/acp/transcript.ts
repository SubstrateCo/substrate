import type { HarnessEventBody } from "@substrate/contracts/harness-runtime";

import { executionInput, matchesExecution } from "../adapters/execution-probe.ts";
import { callsHostTool, toolCallLabel, toolInput, type ToolCall } from "../adapters/tool-label.ts";
import type { AdapterContext, EventScope } from "../adapters/types.ts";
import type { AcpOutput } from "./driver.ts";
import { isDeepStrictEqual } from "node:util";

type ToolProgress = Extract<HarnessEventBody, { type: "item.updated" }>;

interface ToolState {
  call: ToolCall;
  target?: string | null;
  shown?: ToolProgress;
  finished?: boolean;
  executionMatched?: boolean;
}

/** Maps normalized ACP output to the harness's append-only transcript. */
export class AcpTranscript {
  private readonly toolCalls = new Map<string, ToolState>();
  private text = "";
  private messageId: string | undefined;
  private textScope: EventScope | undefined;
  private turn = 0;
  private readonly messageTurns = new Map<string, number>();

  constructor(
    private readonly context: Pick<
      AdapterContext,
      "emit" | "mcpServers" | "hostTools" | "executionProbe"
    >,
    private readonly scope: () => EventScope,
  ) {}

  flush() {
    if (this.text.trim())
      this.context.emit({ type: "text", text: this.text }, this.textScope ?? this.scope());
    this.text = "";
  }

  beginTurn() {
    this.flush();
    this.turn++;
  }

  update(update: Exclude<AcpOutput, { type: "usage" }>) {
    switch (update.type) {
      case "text": {
        // ACP v1/v2 ContentChunk IDs identify one message, even when chunks interleave.
        if (update.messageId && !this.messageTurns.has(update.messageId))
          this.messageTurns.set(update.messageId, this.turn);
        const scope =
          update.messageId && this.messageTurns.get(update.messageId) !== this.turn
            ? "session"
            : this.scope();
        if (update.messageId !== this.messageId || scope !== this.textScope) {
          this.flush();
          this.messageId = update.messageId;
          this.textScope = scope;
        }
        this.text += update.text;
        return;
      }
      case "tool":
        if (!update.child && !this.toolCalls.has(update.toolCallId)) this.flush();
        this.tool(update);
        return;
      case "plan":
        this.flush();
        this.context.emit({ type: "plan.updated", plan: update.plan }, this.scope());
        return;
      case "compaction":
        this.flush();
        this.context.emit(update, this.scope());
        return;
      case "notice":
        this.flush();
        this.context.emit(
          { type: "notice", severity: update.severity, message: update.message },
          this.scope(),
        );
    }
  }

  private tool(update: Extract<AcpOutput, { type: "tool" }>) {
    const created = !this.toolCalls.has(update.toolCallId);
    const state: ToolState = this.toolCalls.get(update.toolCallId) ?? { call: { input: {} } };
    const { call } = state;
    if (update.rawInput !== undefined) {
      call.input = toolInput.parse(update.rawInput);
      if (this.context.executionProbe) {
        const parsed = executionInput.safeParse(update.rawInput);
        state.executionMatched =
          parsed.success && matchesExecution(parsed.data, this.context.executionProbe);
      }
    }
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
    const progress: ToolProgress = {
      type: "item.updated",
      itemId: update.toolCallId,
      itemType: call.kind ?? "tool",
      title,
    };
    if (update.status) progress.status = update.status;
    if (update.summary !== undefined) progress.summary = update.summary;
    this.context.executionProbe?.observe(
      {
        itemId: update.toolCallId,
        matched: call.kind === "execute" && state.executionMatched === true,
        status: update.status,
      },
      this.scope(),
    );
    if (!isDeepStrictEqual(progress, state.shown)) {
      state.shown = progress;
      this.context.emit(progress, this.scope());
    }
    // Exposed children can return to running after an idle snapshot.
    if (
      update.status === "pending" ||
      update.status === "in_progress" ||
      update.status === "paused"
    )
      state.finished = false;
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
