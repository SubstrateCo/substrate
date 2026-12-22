import { eventGroups } from "../activity/groups.ts";
import {
  ownerCreateSubscriptionInput,
  ownerUpdateSubscriptionInput,
  policyForSubscription,
  subscriptionKindOf,
  subscriptionTargetIssues,
  type OwnerCreateSubscriptionInput,
  type OwnerUpdateSubscriptionInput,
} from "./subscriptions.ts";
import { expect, test } from "bun:test";

const input = {
  organizationId: "workspace",
  userAgentId: crypto.randomUUID(),
  instructions: "Summarize the update.",
  standing: true,
};

test("owner workflow conditions stay scoped to project content without standard status filters", () => {
  const value = {
    ...input,
    scope: "container",
    recordId: crypto.randomUUID(),
    standing: false,
    events: ["content"],
    taskStatus: null,
    taskVariant: {
      variantId: crypto.randomUUID(),
      expectedRevision: 3,
      fromStateId: crypto.randomUUID(),
      toStateId: crypto.randomUUID(),
    },
  };
  expect(ownerCreateSubscriptionInput.safeParse(value).success).toBe(true);
  for (const invalid of [
    { scope: "record" },
    { events: ["progress"] },
    { events: ["content", "progress"] },
    { taskStatus: "completed" },
    { changedFields: ["title"] },
    { taskVariant: { ...value.taskVariant, expectedRevision: 0 } },
  ])
    expect(ownerCreateSubscriptionInput.safeParse({ ...value, ...invalid }).success).toBe(false);
  expect(
    ownerCreateSubscriptionInput.safeParse({
      ...value,
      taskVariant: { variantId: value.taskVariant.variantId, expectedRevision: 3, changedTo: true },
    }).success,
  ).toBe(true);
});

test("workflow updates support explicit removal and validate supplied condition combinations", () => {
  const update = (changes: OwnerUpdateSubscriptionInput["changes"]) =>
    ownerUpdateSubscriptionInput.safeParse({ organizationId: "workspace", changes }).success;
  const taskVariant = { variantId: crypto.randomUUID(), expectedRevision: 1 };
  expect(update({ taskVariant })).toBe(true);
  expect(update({ taskVariant: null, events: ["progress"], taskStatus: "completed" })).toBe(true);
  expect(update({ taskVariant, events: ["progress"] })).toBe(false);
  expect(update({ taskVariant, taskStatus: "completed" })).toBe(false);
});

test("standing records need a specific trigger", () => {
  const record = { ...input, scope: "record", recordId: crypto.randomUUID() };
  const valid = (fields: Partial<OwnerCreateSubscriptionInput>) =>
    ownerCreateSubscriptionInput.safeParse({ ...record, ...fields }).success;
  expect(valid({})).toBe(false);
  expect(valid({ events: [...eventGroups] })).toBe(false);
  expect(valid({ events: ["progress"], changedFields: ["title"] })).toBe(false);
  expect(valid({ events: ["content"], changedFields: ["title"] })).toBe(true);
  expect(valid({ standing: false })).toBe(true);
});

test("standing conversation conditions accept every message or replies to one root", () => {
  const watch = { ...input, scope: "conversation", conversationId: crypto.randomUUID() };
  expect(ownerCreateSubscriptionInput.safeParse(watch).success).toBe(true);
  expect(
    ownerCreateSubscriptionInput.safeParse({ ...watch, taskStatus: "completed" }).success,
  ).toBe(false);
  expect(ownerCreateSubscriptionInput.safeParse({ ...watch, standing: false }).success).toBe(true);
  expect(
    ownerCreateSubscriptionInput.safeParse({ ...watch, threadId: crypto.randomUUID() }).success,
  ).toBe(true);
});

test("a task transition cannot be combined with unrelated triggers or record types", () => {
  const task = {
    ...input,
    scope: "type",
    recordTypes: ["task"],
    events: ["progress"],
    taskStatus: "completed",
  };
  expect(ownerCreateSubscriptionInput.safeParse(task).success).toBe(true);
  expect(ownerCreateSubscriptionInput.safeParse({ ...task, taskStatus: "done" }).success).toBe(
    false,
  );
  expect(
    ownerCreateSubscriptionInput.safeParse({ ...task, recordTypes: ["company"] }).success,
  ).toBe(false);
  expect(
    ownerCreateSubscriptionInput.safeParse({ ...task, events: ["progress", "comments"] }).success,
  ).toBe(false);
});

test("subscriptionKindOf and policyForSubscription classify every subscription mode", () => {
  expect(subscriptionKindOf({ scope: "responsible" })).toBe("responsible");
  expect(subscriptionKindOf({ scope: "conversation", automaticSlot: 1, standing: false })).toBe(
    "thread_follow",
  );
  expect(subscriptionKindOf({ scope: "record", standing: true })).toBe("standing");
  expect(subscriptionKindOf({ scope: "record", stopOnCompletion: true })).toBe("completion_watch");
  expect(subscriptionKindOf({ scope: "record" })).toBe("observation");

  expect(policyForSubscription({ scope: "record" })).toMatchObject({
    countsTowardManualLimit: true,
    optionalObservation: true,
    suppressWhenAddressed: true,
    ownerControlled: false,
  });
  expect(policyForSubscription({ scope: "record", standing: true })).toMatchObject({
    countsTowardManualLimit: true,
    optionalObservation: false,
    suppressWhenAddressed: false,
    ownerControlled: true,
  });
  expect(
    subscriptionTargetIssues({
      scope: "record",
      recordId: crypto.randomUUID(),
      groups: ["progress"],
      stopOnCompletion: true,
      standing: true,
    }),
  ).toEqual([
    {
      path: "stopOnCompletion",
      message: "Only a non-standing single-task watch can stop on completion.",
    },
  ]);
});
