import type { WorkspaceApiRequest, WorkspaceApiResult } from "@substrate/contracts/agent-tools/mcp";
import {
  createdRecordIds,
  mcpTools,
  type ToolDefinition,
} from "@substrate/contracts/agent-tools/tools";
import { approvalPendingCode, type TurnEventData } from "@substrate/contracts/agent-work";

import type { LiveTurn, TurnOutput } from "../runtime/context.ts";
import { z } from "zod";

const fields = z.record(z.string(), z.unknown());

export function answersOrigin(
  session: LiveTurn["session"],
  request: WorkspaceApiRequest,
  outputs: TurnOutput[],
) {
  if (request.tool !== "reply") return false;
  const origin = session.origin ?? session.destination;
  if (!origin) return false;
  const direct =
    session.kind === "dm" && !origin.threadId && !request.input.to && !request.input.topLevel;
  // A thread answer may deliberately start a top-level message in its origin channel.
  const topLevel = session.kind === "thread" && request.input.topLevel === true;
  return outputs.some((output) => {
    if (output.kind !== "message" || output.conversationId !== origin.conversationId) return false;
    if (direct || (topLevel && output.threadId === null)) return true;
    return origin.threadId !== null && output.threadId === origin.threadId;
  });
}

/** The turn event of an output. A request event leaves out its kind; the request view has it. */
export function outputView(output: TurnOutput, createdAt: string): TurnEventData["output"] {
  if (output.kind !== "request") return { ...output, createdAt };
  return { kind: "request", id: output.id, createdAt };
}

export function toolOutputs(
  request: WorkspaceApiRequest,
  result: WorkspaceApiResult,
): TurnOutput[] {
  if (!result.success) {
    const { code, requestId } = result.error;
    if (code !== approvalPendingCode || !requestId) return [];
    return [{ kind: "request", id: requestId, requestKind: "proposal" }];
  }
  const definition: ToolDefinition = mcpTools[request.tool];
  const { creates } = definition;
  if (!definition.publishes && !creates) return [];
  const parsed = definition.output.safeParse(result.data);
  if (!parsed.success) return [];
  const data = fields.parse(parsed.data);
  const outputs: TurnOutput[] = [];
  // A tool that creates one of several types does not say which; the owner's turn view does.
  const entityType = creates?.type;
  if (creates && entityType)
    for (const id of createdRecordIds(result.data, creates))
      outputs.push({ kind: "record", entityType, id });
  for (const publication of definition.publishes ?? []) {
    const id = z.string().safeParse(data[publication.id]);
    if (!id.success) continue;
    if (publication.kind === "message") {
      const message: TurnOutput = {
        kind: "message",
        id: id.data,
        conversationId: z.string().parse(data[publication.conversationId]),
        threadId: z.string().nullable().parse(data[publication.threadId]),
      };
      const body = publication.body && z.string().safeParse(request.input[publication.body]);
      if (body && body.success) message.body = body.data;
      outputs.push(message);
    } else {
      outputs.push({ kind: "request", id: id.data, requestKind: publication.requestKind });
    }
  }
  return outputs;
}
