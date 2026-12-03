import { defaultPresencePreferences } from "@substrate/contracts/presence";

import { QueryClient } from "@tanstack/react-query";

import { updatedPresencePreferences } from "./preferences";
import { queryKeys } from "@/queries/keys";
import { expect, test } from "bun:test";

const saved = { ...defaultPresencePreferences, mode: "away" as const };

for (const [change, othersStale] of [
  [{ mode: "away" }, true],
  [{ expiresAt: null }, true],
  [{ sharing: false }, false],
] as const) {
  test(`saved presence preferences are stored; other workspaces go stale: ${othersStale} (${JSON.stringify(change)})`, async () => {
    const client = new QueryClient();
    const own = queryKeys.presencePreferences("org");
    const other = queryKeys.presencePreferences("other");
    const unrelated = [queryKeys.presenceSnapshot("org"), queryKeys.presenceSnapshot("other")];
    for (const key of [own, other, ...unrelated]) client.setQueryData(key, {});
    try {
      await updatedPresencePreferences(client, "org", saved, change);
      expect(client.getQueryData(own)).toEqual(saved);
      expect(client.getQueryState(own)?.isInvalidated).toBe(false);
      expect(client.getQueryState(other)?.isInvalidated).toBe(othersStale);
      for (const key of unrelated) expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    } finally {
      client.clear();
    }
  });
}
