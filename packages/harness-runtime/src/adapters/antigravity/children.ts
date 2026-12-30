import { childUpdateV1 } from "../../acp/v1/events.ts";
import type { SessionUpdate } from "@agentclientprotocol/sdk/unstable";
import { z } from "zod";

type ToolUpdate = Extract<SessionUpdate, { sessionUpdate: "tool_call" | "tool_call_update" }>;

const conversationId = z.uuid();
const inputFields = z.object({
  IsDaemon: z.literal(true).optional().catch(undefined),
  action: z.string().optional().catch(undefined),
});
const swarmFields = z.object({ tool: z.string(), action: z.string().optional() });
const swarmMeta = z.object({ swarm: swarmFields });
const launchTitles = new Set([
  "Running start_subagent",
  "Run start_subagent?",
  "Running invoke_subagent",
  "Run invoke_subagent?",
  "Run invoke_subagent",
]);
const swarmTitles = new Set(["Run swarm", "Running swarm", "Run swarm?"]);
const scheduleTitles = new Set(["Run schedule", "Running schedule"]);

/** agy forwards child calls as "<child UUID>:<call ID>"; root calls can also carry a root prefix. */
export function antigravityChildSessionId(rootSessionId: string, toolCallId: string) {
  const separator = toolCallId.indexOf(":");
  if (separator < 1 || !toolCallId.slice(separator + 1).trim()) return;
  const prefix = toolCallId.slice(0, separator).toLowerCase();
  if (prefix !== rootSessionId.toLowerCase() && conversationId.safeParse(prefix).success)
    return prefix;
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

interface ToolState {
  announced?: boolean;
  kind?: ToolUpdate["kind"];
  title?: string;
  status?: ToolUpdate["status"];
  daemon?: boolean;
  mcp?: boolean;
  swarm?: z.output<typeof swarmFields>;
  action?: string;
}

function terminal(status: ToolState["status"]) {
  return status === "completed" || status === "failed";
}

function launchesChild({ kind, title, mcp, swarm, action }: ToolState) {
  if (mcp || (kind && kind !== "other")) return false;
  if (swarm || (title && swarmTitles.has(title)))
    return (
      (!swarm || swarm.tool === "swarm") &&
      (swarm?.action?.trim() || action?.trim())?.toLowerCase() === "add"
    );
  return title !== undefined && launchTitles.has(title);
}

/**
 * ACP-only evidence for one host turn. See T3Code's AntigravityProtocol.ts
 * (antigravityToolOutlivesPrompt, antigravityChildToolSessionId). A successful
 * launch can precede a child wake, but the launch's status tracks the launch
 * call only; it does not report whether the detached child is still running.
 */
export class AntigravityChildWork {
  private readonly calls = new Map<string, ToolState>();
  private readonly running = new Set<string>();
  private launchedChild = false;

  constructor(private readonly rootSessionId: string) {}

  get active() {
    return this.running.size > 0;
  }

  get expectsFollowUp() {
    return this.launchedChild || this.active;
  }

  /** Managed calls bypass generic foreground tracking. Forwarded calls cannot start steering. */
  onUpdate(update: SessionUpdate): "forwarded" | "command" | undefined {
    if (update.sessionUpdate !== "tool_call" && update.sessionUpdate !== "tool_call_update") return;
    const id = update.toolCallId;
    const forwarded = antigravityChildSessionId(this.rootSessionId, id) !== undefined;
    const state = this.calls.get(id) ?? {};
    const input = inputFields.safeParse(update.rawInput);
    const swarm = swarmMeta.safeParse(update._meta?.antigravity);
    state.announced ||= update.sessionUpdate === "tool_call";
    state.kind = update.kind ?? state.kind;
    state.title = update.title?.trim() ?? state.title;
    state.daemon ||= input.success && input.data.IsDaemon === true;
    state.mcp ||= update._meta?.is_mcp_tool_call === true;
    if (swarm.success) state.swarm = swarm.data.swarm;
    if (input.success && input.data.action !== undefined) state.action = input.data.action;
    if (!terminal(state.status)) state.status = update.status ?? state.status;
    this.calls.set(id, state);

    const scheduled = state.title !== undefined && scheduleTitles.has(state.title);
    const command = scheduled || state.kind === "execute";
    // An update alone can be a late patch from an earlier turn. Only this turn's calls can hold it.
    const completed = state.announced && state.status === "completed";
    if (completed && !forwarded && launchesChild(state)) this.launchedChild = true;
    const active = state.announced && !state.daemon && state.status === "in_progress";
    if (active && (forwarded || (command && !state.mcp))) this.running.add(id);
    else this.running.delete(id);
    if (forwarded) return "forwarded";
    if (command) return "command";
  }
}
