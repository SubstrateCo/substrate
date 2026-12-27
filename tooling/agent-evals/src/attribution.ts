import { mcpTools } from "@substrate/contracts/agent-tools/tools";

import type { RunRecord } from "./runner.ts";

type Turn = RunRecord["turns"][number];

/** A question is not evidence that the agent delivered an answer. */
export function publishedReplies(calls: Turn["calls"]): string[] {
  return calls.flatMap((call) => {
    if (call.tool !== "reply" || (!call.ok && !call.approved)) return [];
    const reply = mcpTools.reply.input.safeParse(call.input);
    return reply.success && !reply.data.ask ? [reply.data.body] : [];
  });
}

/** Collect only publications owned by recorded turns, not other messages in their threads. */
export async function collectReplyEvidence(
  record: RunRecord,
  readable: (body: string) => Promise<string>,
) {
  for (const turn of record.turns) {
    turn.replies = await Promise.all(publishedReplies(turn.calls).map(readable));
    record.replies.push(...turn.replies);
  }
  for (const turn of record.turns)
    for (const call of turn.calls) {
      if (call.tool !== "reply" || (!call.ok && !call.approved)) continue;
      const reply = mcpTools.reply.input.safeParse(call.input);
      if (reply.data?.ask) record.questions.push(reply.data.ask.question);
    }
}

/** Automatic approval continuations belong to the initiating step, not a later request. */
export function repliesForStep(record: RunRecord, step: number): string[] {
  return record.turns
    .filter((turn) => turn.stepIndex === step)
    .flatMap((turn) => turn.replies ?? []);
}

export function repliedInSteps(record: RunRecord, ...steps: number[]): boolean {
  return steps.every((step) => repliesForStep(record, step).some((body) => body.trim().length > 0));
}
