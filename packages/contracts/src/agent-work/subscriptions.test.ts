import { eventGroups } from "../activity/groups.ts";
import {
  ownerCreateSubscriptionInput,
  policyForSubscription,
  subscriptionKindOf,
  subscriptionTargetIssues,
  type OwnerCreateSubscriptionInput,
} from "./subscriptions.ts";
import { expect, test } from "bun:test";

const input = {
  organizationId: "workspace",
  userAgentId: crypto.randomUUID(),
  instructions: "Summarize the update.",
  standing: true,
};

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
  expect(ownerCreateSubscriptionInput.safeParse({ ...task, recordTypes: ["deal"] }).success).toBe(
    false,
  );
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
