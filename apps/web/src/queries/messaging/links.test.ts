import { QueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { domainTargets, invalidateTargets } from "../targets";
import { invalidateChangedMessage } from "./messages/mutations";
import { invalidateRemovedConversation, invalidateSentMessage } from "./mutations";
import { expect, test } from "bun:test";

test("sent, edited, deleted and remote messages refresh source links only in their conversation", async () => {
  const client = new QueryClient();
  const own = [...queryKeys.conversationLinks("org", "one"), undefined];
  const other = [...queryKeys.conversationLinks("org", "two"), undefined];
  const elsewhere = [...queryKeys.conversationLinks("other", "one"), undefined];
  for (const invalidate of [
    () => invalidateSentMessage(client, "org", "one", "https://example.com"),
    () => invalidateChangedMessage(client, "org", "one"),
    () =>
      invalidateTargets(
        client,
        domainTargets("messaging", "org", "one", "messages", { threadId: null }),
      ),
  ]) {
    for (const key of [own, other, elsewhere]) client.setQueryData(key, { items: [] });
    await invalidate();
    expect(client.getQueryState(own)?.isInvalidated).toBe(true);
    expect(client.getQueryState(other)?.isInvalidated).toBe(false);
    expect(client.getQueryState(elsewhere)?.isInvalidated).toBe(false);
  }
  await invalidateRemovedConversation(client, "org", "one");
  expect(client.getQueryState(own)).toBeUndefined();
  expect(client.getQueryData(other)).toEqual({ items: [] });
  client.clear();
});
