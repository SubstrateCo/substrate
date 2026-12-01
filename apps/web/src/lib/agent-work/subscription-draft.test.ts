import {
  blankSubscriptionDraft,
  subscriptionChanges,
  subscriptionCreateFields,
  subscriptionDraft,
  subscriptionDraftErrors,
} from "./subscription-draft";
import { subscription } from "./test-support";
import { expect, test } from "bun:test";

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
  const draft = { ...subscriptionDraft(builtIn), level: "propose" as const };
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
    level: "report",
    includeAgents: false,
  });
  expect(subscriptionCreateFields({ ...draft, scope: "type" })).toEqual({
    scope: "type",
    recordTypes: ["deal"],
    events: ["progress", "comments"],
    instructions: "Watch it",
    level: "report",
    includeAgents: false,
  });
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
      level: "act",
      includeAgents: true,
      instructions: "Post a summary. ",
    }),
  ).toEqual({ level: "act", includeAgents: true, instructions: "Post a summary." });
});
