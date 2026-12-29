import { queuedSources } from "./work-detail";
import { item } from "@/lib/agent-work/test-support";
import { expect, test } from "bun:test";

test("queued work groups subscription events and respects withheld sources and reasons", () => {
  const event = (id: string) =>
    item({
      id,
      source: "subscription_event",
      sourceRef: {
        source: "subscription_event",
        subscriptionId: "watch",
        activityIds: [id],
        messageIds: [],
        more: 0,
      },
    });
  const queue = {
    sessionId: "session",
    subject: null,
    waitReason: "capacity" as const,
    blockingTurnId: null,
    items: [item(), item({ id: "hidden", sourceRef: null }), event("one"), event("two")],
  };
  const sources = queuedSources(queue);
  expect(sources.sourceMessages.map((message) => message.messageId)).toEqual(["m1"]);
  expect(sources.subscriptionIds).toEqual(["watch"]);
  expect(sources.wakeReasons).toEqual(["Owner message", "Subscribed activity"]);
  expect(queuedSources({ ...queue, wakeReasons: [] }).wakeReasons).toEqual([]);
});
