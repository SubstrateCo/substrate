import { subscription } from "../test-support";
import {
  groupSubscriptions,
  hiddenSubscriptionRecord,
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
    const thread = subscriptionTarget({ ...channel, scopeThreadId: "root" });
    expect(thread).toMatchObject({ kind: "conversation", threadId: "root" });
    expect(subscriptionTargetText(thread)).toBe("Thread in #launch");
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
          entityTypes: ["task", "company", "project"],
        }),
      ),
    ).toEqual({ kind: "text", text: "All tasks, companies, and projects" });
    expect(subscriptionTarget(subscription({ scope: "responsible", scopeRecord: null }))).toEqual({
      kind: "text",
      text: "Records it is responsible for",
    });
  });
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
