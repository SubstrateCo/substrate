import type { AgentWorkStore } from "@substrate/client-storage/agent-work";
import type { DeviceTranscriptEntry } from "@substrate/contracts/device-api";

import { z } from "zod";

/** Cursors are per-turn event sequences, so long transcripts never stop at the host's first page. */
export async function transcriptPage(
  events: Pick<AgentWorkStore["events"], "list">,
  input: {
    organizationId: string;
    turnId: string;
    cursor?: string;
    attempt?: number;
  },
) {
  let after =
    input.cursor === undefined
      ? 0
      : z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).parse(input.cursor);
  const collected: DeviceTranscriptEntry[] = [];
  while (collected.length <= 500) {
    const batch = await events.list(input.organizationId, input.turnId, after, 501);
    for (const event of batch) {
      if (input.attempt === undefined || event.attempt === input.attempt) collected.push(event);
      if (collected.length > 500) break;
    }
    if (collected.length > 500 || batch.length < 501) break;
    const last = batch.at(-1);
    if (!last || last.seq <= after) throw new Error("Transcript cursor did not advance.");
    after = last.seq;
  }
  const entries = collected.slice(0, 500);
  return { entries, nextCursor: collected.length > 500 ? String(entries.at(-1)!.seq) : null };
}
