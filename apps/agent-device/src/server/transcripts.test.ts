import type { DeviceTranscriptEntry } from "@substrate/contracts/device-api";

import { transcriptPage } from "./transcripts.ts";
import { expect, test } from "bun:test";

test("transcript cursors read past 1000 events and keep attempt filtering across page boundaries", async () => {
  const turnId = crypto.randomUUID();
  const entries: DeviceTranscriptEntry[] = Array.from({ length: 1600 }, (_, index) => ({
    turnId,
    seq: index + 1,
    attempt: index < 1100 ? 1 : 2,
    itemId: null,
    kind: "text",
    data: { text: String(index) },
    createdAt: new Date(0).toISOString(),
  }));
  const events = {
    list: async (organizationId: string, id: string, after = 0, limit = 1000) => {
      expect(organizationId).toBe("org-a");
      expect(id).toBe(turnId);
      return entries.filter((event) => event.seq > after).slice(0, limit);
    },
  };
  const all: number[] = [];
  let cursor: string | undefined;
  do {
    const page = await transcriptPage(events, { organizationId: "org-a", turnId, cursor });
    all.push(...page.entries.map((event) => event.seq));
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  expect(all).toEqual(entries.map((event) => event.seq));
  const second = await transcriptPage(events, { organizationId: "org-a", turnId, attempt: 2 });
  expect(second.entries).toHaveLength(500);
  expect(second.entries[0]?.seq).toBe(1101);
  expect(second.nextCursor).toBeNull();
  // The first connection received only a page; reconnect resumes its last committed seq.
  const firstConnection = await transcriptPage(events, { organizationId: "org-a", turnId });
  const resumed = [...firstConnection.entries];
  let resumedCursor = String(resumed.at(-1)!.seq);
  for (;;) {
    const page = await transcriptPage(events, {
      organizationId: "org-a",
      turnId,
      cursor: resumedCursor,
    });
    resumed.push(...page.entries);
    if (!page.nextCursor) break;
    resumedCursor = page.nextCursor;
  }
  expect(resumed.map((entry) => entry.seq)).toEqual(entries.map((entry) => entry.seq));
  expect(new Set(resumed.map((entry) => entry.seq)).size).toBe(1600);
});
