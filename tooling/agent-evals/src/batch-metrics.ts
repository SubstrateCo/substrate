import { mcpTools, toolBatches } from "@substrate/contracts/agent-tools/tools";

import type { RunRecord } from "./runner.ts";
import type { McpToolName } from "./scenario.ts";
import { z } from "zod";

const sharedRowTargets = z.object({ rows: z.array(z.unknown()) });
const conversationMoves = z.array(z.object({ conversationIds: z.array(z.unknown()) }));

export interface BatchObservation {
  tool: string;
  requestedItems: number | null;
  executed: boolean;
  pending: boolean;
  approved?: boolean;
  milliseconds: number;
}

/** Trace observations only: item counts are not database writes or persisted effects. */
export function observeBatches(record: RunRecord): BatchObservation[] {
  return record.turns
    .flatMap((turn) => turn.calls)
    .flatMap((call) => {
      if (!Object.hasOwn(mcpTools, call.tool)) return [];
      // SAFETY: the own-key check above restricts the name to the tool registry.
      const name = call.tool as McpToolName;
      const batch = toolBatches[name];
      if (!batch) return [];
      const sharedRows = sharedRowTargets.safeParse(call.input.patch).data?.rows;
      const items = [
        call.input[batch.field],
        ...(batch.field === "updates" ? [call.input.recordIds] : []),
        ...(batch.field === "mutations" ? [sharedRows] : []),
      ].find(Array.isArray);
      let requestedItems =
        items?.length ?? (mcpTools[name].input.safeParse(call.input).success ? 1 : null);
      if (!items && batch.field === "conversationIds") {
        const moves = conversationMoves.safeParse(call.input.moves).data;
        if (moves)
          requestedItems = moves.reduce((sum, move) => sum + move.conversationIds.length, 0);
      }
      const observation: BatchObservation = {
        tool: call.tool,
        requestedItems,
        executed: call.ok || call.approved === true,
        pending: call.code === "APPROVAL_PENDING" && call.approved === undefined,
        milliseconds: call.ms,
      };
      if (call.approved !== undefined) observation.approved = call.approved;
      return [observation];
    });
}
