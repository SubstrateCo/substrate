import { subscription } from "../test-support";
import {
  describeEventGroups,
  describeSubscriptionFigures,
  groupSubscriptions,
  hiddenSubscriptionRecord,
  subscribableContainerKinds,
  subscriptionStatusLabel,
  subscriptionTarget,
  subscriptionTargetText,
} from "./subscriptions";
import { describe, expect, test } from "bun:test";

describe("subscription targets", () => {
  test("a record the owner can't open shows a placeholder, never a name", () => {
    const hidden = subscription({
      scopeRecord: { id: "task", entityType: "task", title: null },
    });
    expect(subscriptionTarget(hidden)).toEqual({ kind: "hidden", text: hiddenSubscriptionRecord });
    expect(subscriptionTarget({ ...hidden, scope: "container" })).toEqual({
      kind: "hidden",
      text: "Everything in a record you can’t open",
    });
  });

  test("a readable record or container links to the record", () => {
    expect(subscriptionTarget(subscription())).toEqual({
      kind: "record",
      record: { id: "task", entityType: "task", title: "Launch plan" },
    });
    const container = subscription({
      scope: "container",
      scopeRecord: { id: "project", entityType: "project", title: "Website" },
    });
    expect(subscriptionTarget(container)).toMatchObject({ kind: "container" });
  });

  test("a conversation reads as its messages, and one the owner can't open shows no name", () => {
    const channel = subscription({
      scope: "conversation",
      scopeRecord: null,
      scopeConversation: { id: "c1", kind: "channel", title: "launch" },
    });
    expect(subscriptionTargetText(subscriptionTarget(channel))).toBe("Messages in #launch");
    const group = {
      ...channel,
      scopeConversation: { id: "c2", kind: "group" as const, title: "Launch team" },
    };
    expect(subscriptionTargetText(subscriptionTarget(group))).toBe("Messages in Launch team");
    const hidden = {
      ...channel,
      scopeConversation: { ...channel.scopeConversation!, title: null },
    };
    expect(subscriptionTarget(hidden)).toEqual({
      kind: "hidden",
      text: "A conversation you can’t open",
    });
  });

  test("type and responsible scopes describe what they cover", () => {
    expect(
      subscriptionTarget(
        subscription({
          scope: "type",
          scopeRecord: null,
          entityTypes: ["task", "deal", "project"],
        }),
      ),
    ).toEqual({ kind: "text", text: "All tasks, deals, and projects" });
    expect(subscriptionTarget(subscription({ scope: "responsible", scopeRecord: null }))).toEqual({
      kind: "text",
      text: "Records it is responsible for",
    });
  });
});

test("event groups read in their stable order, and every group reads as all changes", () => {
  expect(describeEventGroups(["comments", "progress"])).toBe("Status or stage and comments");
  expect(
    describeEventGroups([
      "lifecycle",
      "responsibility",
      "progress",
      "content",
      "related",
      "comments",
    ]),
  ).toBe("All changes");
});

test("figures name skipped events only when there are some", () => {
  const { figures } = subscription();
  expect(describeSubscriptionFigures({ ...figures, eventsMatched: 1, turns: 2 })).toEqual([
    "1 event",
    "2 runs in 30 days",
  ]);
  expect(
    describeSubscriptionFigures({ ...figures, eventsMatched: 1200, eventsSkipped: 3 }),
  ).toEqual(["1,200 events", "0 runs in 30 days", "3 events skipped"]);
});

test("an external agent's subscription names no runs: its events reach its inbox", () => {
  const { figures } = subscription();
  expect(describeSubscriptionFigures({ ...figures, eventsMatched: 4 }, false)).toEqual([
    "4 events",
  ]);
});

test("a quiet pause is told apart from a pause by a person", () => {
  expect(subscriptionStatusLabel({ status: "active", pauseReason: null })).toBe("Active");
  expect(subscriptionStatusLabel({ status: "paused", pauseReason: "owner" })).toBe("Paused");
  expect(subscriptionStatusLabel({ status: "paused", pauseReason: "quiet" })).toBe(
    "Paused · quiet",
  );
});

test("groups active subscriptions before paused ones, built-in first, then by newest event", () => {
  const builtIn = subscription({ id: "built-in", scope: "responsible", createdBy: "system" });
  const recent = subscription({ id: "recent", lastEventAt: "2026-11-09T10:00:00Z" });
  const older = subscription({ id: "older", lastEventAt: "2026-11-08T12:00:00Z" });
  const silent = subscription({ id: "silent" });
  const paused = subscription({ id: "paused", status: "paused", pauseReason: "owner" });
  expect(
    groupSubscriptions([silent, paused, older, builtIn, recent]).map(({ group, subscriptions }) => [
      group,
      subscriptions.map((item) => item.id),
    ]),
  ).toEqual([
    ["active", ["built-in", "recent", "older", "silent"]],
    ["paused", ["paused"]],
  ]);
  expect(groupSubscriptions([])).toEqual([]);
});

test("only types that hold other records are offered as containers", () => {
  expect(subscribableContainerKinds).toContain("project");
  expect(subscribableContainerKinds).toContain("table");
  expect(subscribableContainerKinds).not.toContain("task");
});
