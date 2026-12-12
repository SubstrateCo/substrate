import { subscription } from "../test-support";
import {
  blankSubscriptionDraft,
  subscriptionChanges,
  subscriptionCreateFields,
  subscriptionDraft,
  subscriptionDraftErrors,
} from "./draft";
import { expect, test } from "bun:test";

test("a task status survives edits and clearing it sends an explicit null", () => {
  const current = subscription({ standing: true, groups: ["progress"], taskStatus: "completed" });
  const draft = subscriptionDraft(current);
  expect(subscriptionDraftErrors(draft, current)).toEqual({});
  expect(subscriptionCreateFields(draft)).toMatchObject({
    taskStatus: "completed",
    events: ["progress"],
  });
  expect(subscriptionChanges(current, { ...draft, instructions: "Report completion." })).toEqual({
    instructions: "Report completion.",
  });
  expect(subscriptionChanges(current, { ...draft, taskStatus: null })).toEqual({
    taskStatus: null,
  });
  expect(
    subscriptionDraftErrors({ ...draft, events: ["progress", "comments"] }, current),
  ).toHaveProperty("events");
});

test("content filters persist as sets without revising an unchanged brief", () => {
  const current = subscription({
    groups: ["content"],
    standing: true,
    changedFields: ["title", "priority"],
  });
  const draft = subscriptionDraft(current);
  expect(subscriptionCreateFields(draft)).toMatchObject({ changedFields: ["title", "priority"] });
  expect(subscriptionChanges(current, { ...draft, changedFields: ["priority", "title"] })).toEqual(
    {},
  );
  expect(subscriptionChanges(current, { ...draft, changedFields: [] })).toEqual({
    changedFields: [],
  });
});

test("a new subscription must name its target, its events and its instructions", () => {
  const blank = blankSubscriptionDraft();
  expect(subscriptionDraftErrors({ ...blank, events: [] })).toEqual({
    record: "Choose a record.",
    events: "Choose at least one kind of change.",
    instructions: "Say what it should do when something changes.",
  });
  expect(subscriptionDraftErrors({ ...blank, scope: "type", instructions: "Sum up" })).toEqual({
    recordTypes: "Choose at least one record type.",
  });
});

test("an edit keeps its target, and unchanged empty instructions don't block it", () => {
  const builtIn = subscription({ scope: "responsible", scopeRecord: null, instructions: "" });
  const draft = { ...subscriptionDraft(builtIn), includeAgents: true };
  expect(subscriptionDraftErrors(draft, builtIn)).toEqual({});
  const cleared = subscription();
  expect(
    subscriptionDraftErrors({ ...subscriptionDraft(cleared), instructions: " " }, cleared),
  ).toEqual({
    instructions: "Say what it should do when something changes.",
  });
});

test("the create request names a record or the record types, never both", () => {
  const draft = {
    ...blankSubscriptionDraft(),
    recordId: "task",
    recordTypes: ["deal" as const],
    instructions: "  Watch it  ",
    events: ["comments" as const, "progress" as const],
  };
  expect(subscriptionCreateFields(draft)).toEqual({
    scope: "record",
    recordId: "task",
    events: ["progress", "comments"],
    instructions: "Watch it",
    includeAgents: false,
  });
  expect(subscriptionCreateFields({ ...draft, scope: "type" })).toEqual({
    scope: "type",
    recordTypes: ["deal"],
    events: ["progress", "comments"],
    instructions: "Watch it",
    includeAgents: false,
  });
});

test("a conversation subscription names its conversation and never sends event kinds", () => {
  const blank = { ...blankSubscriptionDraft(), scope: "conversation" as const, events: [] };
  expect(subscriptionDraftErrors({ ...blank, instructions: "Answer questions" })).toEqual({
    conversation: "Choose a channel or group.",
  });
  expect(
    subscriptionCreateFields({
      ...blank,
      conversationId: "c1",
      recordId: "task",
      instructions: "Answer",
    }),
  ).toEqual({
    scope: "conversation",
    conversationId: "c1",
    instructions: "Answer",
    includeAgents: false,
  });
  const current = subscription({
    scope: "conversation",
    scopeRecord: null,
    scopeConversation: { id: "c1", kind: "channel", title: "launch" },
    groups: ["comments"],
  });
  expect(
    subscriptionChanges(current, {
      ...subscriptionDraft(current),
      events: [],
      includeAgents: true,
    }),
  ).toEqual({ includeAgents: true });
});

test("an update sends only what the owner changed", () => {
  const current = subscription();
  const unchanged = {
    ...subscriptionDraft(current),
    events: ["comments" as const, "progress" as const],
  };
  expect(subscriptionChanges(current, unchanged)).toEqual({});
  expect(
    subscriptionChanges(current, {
      ...unchanged,
      includeAgents: true,
      instructions: "Post a summary. ",
    }),
  ).toEqual({ includeAgents: true, instructions: "Post a summary." });
});

test("a thread filter survives other edits and can be cleared without changing event kinds", () => {
  const root = "01a25724-fe2c-769f-b9c8-d97fee4609ed";
  const current = subscription({
    scope: "conversation",
    scopeConversation: { id: "c1", kind: "channel", title: "launch" },
    scopeThreadId: root,
  });
  const draft = subscriptionDraft(current);
  expect(subscriptionChanges(current, draft)).toEqual({});
  expect(subscriptionCreateFields(draft)).toMatchObject({ conversationId: "c1", threadId: root });
  expect(subscriptionChanges(current, { ...draft, instructions: "Watch new evidence." })).toEqual({
    instructions: "Watch new evidence.",
  });
  expect(subscriptionChanges(current, { ...draft, threadId: "" })).toEqual({ threadId: null });
  expect(subscriptionDraftErrors({ ...draft, threadId: "not-an-id" }, current)).toHaveProperty(
    "thread",
  );
});
