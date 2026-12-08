import { toFeedItem, type FeedRow } from "./feed-item";
import { expect, test } from "bun:test";

const base: FeedRow = {
  id: "n1",
  kind: "assignment",
  readAt: null,
  createdAt: new Date("2026-01-01T00:00:00Z"),
  entityId: null,
  messageId: null,
  work: null,
  conversationId: null,
  conversation: null,
  threadId: null,
  actorName: "Alice",
  actorImage: null,
  actorAvatar: null,
  actorProvider: null,
  alert: true,
  activityAction: null,
  recordState: null,
};

test("work notices take the current work title and project, and hide unreadable work", () => {
  const work = { title: "Ship", entityType: "task" as const, location: "p1" };
  expect(toFeedItem({ ...base, entityId: "t1", work })).toEqual({
    id: "n1",
    kind: "assignment",
    readAt: null,
    createdAt: base.createdAt,
    actorName: "Alice",
    actorImage: null,
    actorAvatar: null,
    actorProvider: null,
    alert: true,
    title: "Ship",
    entityId: "t1",
    entityType: "task",
    location: "p1",
    conversationId: null,
    messageId: null,
    threadId: null,
    source: { kind: "record", name: "Task" },
    excerpt: null,
    change: null,
  });
  expect(toFeedItem({ ...base, entityId: "t1" })).toBeNull();
});

test("record updates say what changed, from the change and the record's current state", () => {
  const task = { title: "Ship", entityType: "task" as const, location: "p1" };
  const deal = { title: "Renewal", entityType: "deal" as const, location: null };
  const change = (row: Partial<FeedRow>) =>
    toFeedItem({ ...base, kind: "update", entityId: "r1", work: task, ...row })?.change;
  expect(change({ activityAction: "status_changed", recordState: "completed" })).toBe("completed");
  expect(change({ activityAction: "status_changed", recordState: "canceled" })).toBe("canceled");
  // Reopened since: the stored change no longer says how it ended.
  expect(change({ activityAction: "status_changed", recordState: "in_progress" })).toBe("updated");
  expect(change({ work: deal, activityAction: "stage_changed", recordState: "won" })).toBe("won");
  expect(change({ work: deal, activityAction: "stage_changed", recordState: "lost" })).toBe("lost");
  expect(change({ work: deal, activityAction: "stage_changed", recordState: "open" })).toBe(
    "updated",
  );
  expect(change({ activityAction: "assignee_changed" })).toBe("reassigned");
  expect(change({ work: deal, activityAction: "owner_changed" })).toBe("reassigned");
  expect(change({ activityAction: null })).toBe("updated");
  expect(change({ kind: "assignment", activityAction: "assignee_changed" })).toBeNull();
});

test("assignment notices render records outside tasks", () => {
  expect(
    toFeedItem({
      ...base,
      entityId: "deal-1",
      work: { title: "Renewal", entityType: "deal", location: null },
    }),
  ).toMatchObject({
    title: "Renewal",
    entityType: "deal",
    source: { kind: "record", name: "Deal" },
  });
});

test("message notices are titled by kind, carry their place and excerpt, and hide without a visible conversation", () => {
  const conversation = {
    name: "launch",
    kind: "channel" as const,
    private: false,
    excerpt: "Ready?",
  };
  const message = { ...base, messageId: "m1", conversationId: "c1", conversation };
  expect(toFeedItem({ ...message, kind: "mention" })).toMatchObject({
    title: "You were mentioned",
    conversationId: "c1",
    messageId: "m1",
    entityId: null,
    source: { kind: "channel", name: "launch", private: false },
    excerpt: "Ready?",
  });
  expect(toFeedItem({ ...message, kind: "reply" })?.title).toBe("New thread reply");
  expect(
    toFeedItem({
      ...message,
      kind: "reply",
      conversation: { ...conversation, kind: "discussion", name: "Ship" },
    }),
  ).toMatchObject({ title: "New comment", source: { kind: "discussion", name: "Ship" } });
  expect(toFeedItem({ ...message, conversationId: null })).toBeNull();
  expect(toFeedItem({ ...message, conversation: null })).toBeNull();
});
