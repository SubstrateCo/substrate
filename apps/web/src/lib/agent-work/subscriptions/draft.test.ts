import { standardTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { subscription } from "../test-support";
import {
  blankSubscriptionDraft,
  subscriptionChanges,
  subscriptionCreateFields,
  subscriptionDraft,
  subscriptionDraftErrors,
  taskVariantDraftError,
} from "./draft";
import { expect, test } from "bun:test";

test("editing instructions preserves row triggers until the owner replaces or clears them", () => {
  const current = subscription({
    scope: "record",
    scopeRecord: { id: "table", entityType: "table", title: "Leads" },
    groups: ["content"],
    actions: ["row_created"],
  });
  const draft = subscriptionDraft(current);
  expect(draft.actions).toEqual(["row_created"]);
  expect(subscriptionChanges(current, { ...draft, instructions: "Review leads" })).toEqual({
    instructions: "Review leads",
  });
  expect(subscriptionChanges(current, { ...draft, actions: ["row_updated"] })).toEqual({
    actions: ["row_updated"],
  });
  expect(subscriptionChanges(current, { ...draft, actions: [] })).toEqual({ actions: [] });
});

test("project task workflow filters survive readback and require explicit removal", () => {
  const taskVariant = {
    variantId: "type",
    expectedRevision: 3,
    fromStateId: "draft",
    toStateId: "review",
    changedTo: true as const,
  };
  const current = subscription({
    scope: "container",
    scopeRecord: { id: "project", entityType: "project", title: "Project" },
    groups: ["content"],
    taskVariant,
  });
  const draft = subscriptionDraft(current);
  expect(subscriptionDraftErrors(draft, current)).toEqual({});
  const created = subscriptionCreateFields(draft);
  expect(created).toMatchObject({ taskVariant, events: ["content"] });
  expect(created).not.toHaveProperty("taskStatus");
  expect(subscriptionChanges(current, draft)).toEqual({});
  expect(subscriptionChanges(current, { ...draft, instructions: "Report it." })).toEqual({
    instructions: "Report it.",
  });
  expect(subscriptionChanges(current, { ...draft, taskVariant: null })).toEqual({
    taskVariant: null,
  });
  expect(subscriptionDraftErrors({ ...draft, events: ["progress"] }, current)).toHaveProperty(
    "taskVariant",
  );
  expect(subscriptionDraftErrors({ ...draft, taskStatus: "completed" }, current)).toHaveProperty(
    "taskVariant",
  );
});

test("task workflow validation uses catalog revision and never repairs stale selections", () => {
  const configuration = {
    ...standardTaskConfiguration("00000000-0000-4000-8000-000000000010"),
    revision: 9,
    catalogRevision: 3,
  };
  const selection = {
    variantId: configuration.catalog.variants[0]!.id,
    expectedRevision: 3,
    toStateId: configuration.catalog.lifecycles[0]!.states[1]!.id,
  };
  expect(taskVariantDraftError(selection, configuration)).toBeUndefined();
  expect(taskVariantDraftError(selection)).toBeDefined();
  expect(taskVariantDraftError({ ...selection, expectedRevision: 9 }, configuration)).toBeDefined();
  expect(
    taskVariantDraftError({ ...selection, toStateId: "missing" }, configuration),
  ).toBeDefined();
  configuration.catalog.variants[0]!.retired = true;
  expect(taskVariantDraftError(selection, configuration)).toBeDefined();
  expect(selection.expectedRevision).toBe(3);
});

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
  const draft = subscriptionDraft(builtIn);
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
    recordTypes: ["task" as const],
    instructions: "  Watch it  ",
    events: ["comments" as const, "progress" as const],
  };
  expect(subscriptionCreateFields(draft)).toEqual({
    scope: "record",
    recordId: "task",
    events: ["progress", "comments"],
    instructions: "Watch it",
  });
  expect(subscriptionCreateFields({ ...draft, scope: "type" })).toEqual({
    scope: "type",
    recordTypes: ["task"],
    events: ["progress", "comments"],
    instructions: "Watch it",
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
    }),
  ).toEqual({});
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
      instructions: "Post a summary. ",
    }),
  ).toEqual({ instructions: "Post a summary." });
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
