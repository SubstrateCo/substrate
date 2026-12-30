import type { WorkspaceApiRequest, WorkspaceApiResult } from "@substrate/contracts/agent-tools/mcp";

import { resultBytes } from "./result-bytes.ts";
import type { RunRecord } from "./runner.ts";

type Turn = RunRecord["turns"][number];
type Call = Turn["calls"][number];
type Request = Pick<WorkspaceApiRequest, "input" | "turn"> & { tool: string };

export interface TrialToolTrace {
  record: Turn;
  invocationIndex: number;
  afterCall?: (call: Call) => Promise<void>;
}

/** Keep overlapping sessions and late attempt results out of each other's evidence. */
export async function recordTrialTool(
  traces: Map<string, TrialToolTrace>,
  request: Request,
  work: () => Promise<WorkspaceApiResult>,
  changeFailed: (error: Error) => void,
) {
  const active = traces.get(request.turn.turnId);
  if (!active || active.record.attempt !== request.turn.attempt)
    throw new Error(`No live trace for attempt ${request.turn.turnId}:${request.turn.attempt}`);
  const started = Date.now();
  const invocationIndex = active.invocationIndex;
  const result = await work();
  const call: Call = {
    startedAtMs: started,
    invocationIndex,
    turnId: active.record.turnId,
    sessionId: active.record.sessionId,
    tool: request.tool,
    input:
      request.tool === "upload_file"
        ? { ...request.input, data: "[file bytes omitted]" }
        : request.input,
    ok: result.success,
    bytes: resultBytes(result),
    ms: Date.now() - started,
  };
  if (!result.success) {
    call.proposalId = result.error.requestId;
    call.code = result.error.code;
    call.message = result.error.message;
  }
  active.record.calls.push(call);
  if (traces.get(request.turn.turnId) === active && active.afterCall)
    try {
      await active.afterCall(call);
    } catch (error) {
      changeFailed(error instanceof Error ? error : new Error(String(error)));
    }
  return result;
}
