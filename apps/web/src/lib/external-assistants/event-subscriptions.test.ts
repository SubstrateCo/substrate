import { eventSubscriptionSummary, takesEvents } from "./event-subscriptions";
import { expect, test } from "bun:test";

test("the Instant replies row says whether the assistant subscribed and when it renews", () => {
  expect(eventSubscriptionSummary({ active: 0, refreshBefore: null })).toEqual({
    subscribed: false,
    text: "Not subscribed — the assistant checks on its own schedule.",
    renewsBefore: null,
  });
  expect(
    eventSubscriptionSummary({ active: 2, refreshBefore: "2026-12-02T10:00:00.000Z" }),
  ).toEqual({
    subscribed: true,
    text: "Subscribed · renews before",
    renewsBefore: "2026-12-02T10:00:00.000Z",
  });
});

test("only a provider whose client subscribes by itself gets the read-only row", () => {
  expect(takesEvents("openai_dots")).toBe(true);
  expect(takesEvents("grok_bot")).toBe(false);
  expect(takesEvents("muse")).toBe(false);
});
