import type { WorkspaceApiRequest, WorkspaceApiResult } from "@substrate/contracts/agent-tools/mcp";
import { fieldValues, mcpTools, type ToolDefinition } from "@substrate/contracts/agent-tools/tools";
import { approvalPendingCode, type TurnEventData } from "@substrate/contracts/agent-work";

import type { TurnOutput } from "../runtime/context.ts";
import { z } from "zod";

const fields = z.record(z.string(), z.unknown());

/** The turn event of an output. A request event leaves out its kind; the request view has it. */
export function outputView(output: TurnOutput, createdAt: string): TurnEventData["output"] {
  if (output.kind !== "request") return { ...output, createdAt };
  return { kind: "request", id: output.id, createdAt };
}

export function toolOutputs(
  request: WorkspaceApiRequest,
  result: WorkspaceApiResult,
): { turnId: string; outputs: TurnOutput[] } | null {
  if (!result.success) {
    const { code, requestId } = result.error;
    if (code !== approvalPendingCode || !requestId) return null;
    return {
      turnId: request.turn.turnId,
      outputs: [{ kind: "request", id: requestId, requestKind: "proposal" }],
    };
  }
  const definition: ToolDefinition = mcpTools[request.tool];
  const { creates } = definition;
  if (!definition.publishes && !creates) return null;
  const parsed = definition.output.safeParse(result.data);
  if (!parsed.success) return null;
  const data = fields.parse(parsed.data);
  const outputs: TurnOutput[] = [];
  // A tool that creates one of several types does not say which; the owner's turn view does.
  const entityType = creates?.type;
  if (creates && entityType)
    for (const id of fieldValues(result.data, creates.field))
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
  return outputs.length ? { turnId: request.turn.turnId, outputs } : null;
}
