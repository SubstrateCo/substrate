import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { QueryClient } from "@tanstack/react-query";

import { queryKeys } from "@/queries/keys";
import { testRealtimeCache } from "@/queries/realtime/test-support";
import { afterEach, beforeEach, expect, test, vi } from "bun:test";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

for (const workOrganizationId of ["other", "org"]) {
  test(`an attention hint from ${workOrganizationId === "org" ? "this" : "another"} workspace refreshes ${workOrganizationId === "org" ? "the count and Focus" : "only the count"}`, async () => {
    const client = new QueryClient();
    const count = queryKeys.attention("user");
    const focus = queryKeys.attentionFocus("user", "org");
    const tasks = queryKeys.tasks("org");
    for (const key of [count, focus, tasks]) client.setQueryData(key, {});
    const cache = testRealtimeCache(client);
    try {
      await cache.receive({
        version: 1,
        type: "change",
        id: crypto.randomUUID(),
        organizationId: "org",
        domain: "attention",
        workOrganizationId,
      });
      await advanceTimersAsync(100);
      expect(client.getQueryState(count)?.isInvalidated).toBe(true);
      expect(client.getQueryState(focus)?.isInvalidated).toBe(workOrganizationId === "org");
      expect(client.getQueryState(tasks)?.isInvalidated).toBe(false);
    } finally {
      cache.dispose();
      client.clear();
    }
  });
}
