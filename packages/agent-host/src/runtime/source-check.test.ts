import { inaccessibleItems, sourceRequest } from "./source-check.ts";
import { runtimeFixture } from "./test-support.ts";
import { expect, test } from "bun:test";

test("requests each message once in first-seen order and rejects every item requiring a missing message", async () => {
  const f = await runtimeFixture();
  try {
    const { item, session, messageId, conversationId } = f.ownerItem({ visible: false });
    const review = f.control.item(session.id, {
      source: "subscription_review",
      reason: "weekly",
      period: "2026-W01",
      review: {
        since: "2025-12-29T00:00:00Z",
        through: "2026-01-05T00:00:00Z",
        previousTurnId: null,
        messageIds: ["optional", messageId, "optional", "context"],
        more: false,
      },
    });
    const thread = f.control.item(session.id, {
      source: "thread_context",
      conversationId,
      threadId: messageId,
      targetTurnId: "turn",
      messageIds: [messageId],
    });
    const items = [review, thread, item];
    expect(sourceRequest(items)).toEqual(["optional", messageId, "context"]);
    const messages = new Map<string, unknown>();
    const hidden = inaccessibleItems(items, messages);
    expect(hidden).toHaveLength(2);
    expect(hidden[0]).toBe(thread);
    expect(hidden[1]).toBe(item);
    messages.set(messageId, { id: messageId });
    expect(inaccessibleItems(items, messages)).toEqual([]);
  } finally {
    await f.close();
  }
});
