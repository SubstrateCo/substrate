import type { EnvelopeItem } from "@substrate/contracts/agent-work";

import { memoryQuery } from "./relevance.ts";
import { expect, test } from "bun:test";

test("recall follows the current owner request rather than quoted thread history", () => {
  const item = (
    source: EnvelopeItem["source"],
    body: string,
    authorKind: EnvelopeItem["authorKind"],
  ): EnvelopeItem => ({
    id: crypto.randomUUID(),
    source,
    body,
    authorKind,
    author: null,
    conversationId: null,
    threadId: null,
    messageId: null,
  });
  expect(
    memoryQuery([
      item("thread_context", "Acme legal Acme legal Acme legal", "agent"),
      item("thread_context", "An older owner request about Acme", "owner"),
      item("owner_message", "Draft the investor update.", "owner"),
    ]),
  ).toBe("Draft the investor update.");
});
