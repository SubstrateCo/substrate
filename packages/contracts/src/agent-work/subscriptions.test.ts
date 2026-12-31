import { eventGroups } from "../activity/groups.ts";
import {
  policyForSubscription,
  subscriptionConditionError,
  subscriptionKindOf,
  subscriptionTargetIssues,
  taskVariantConditionError,
} from "./subscriptions.ts";
import { expect, test } from "bun:test";

test("owner workflow conditions stay scoped to project content without standard status filters", () => {
  const value = {
    scope: "container" as const,
    groups: ["content"] as const,
    taskStatus: null,
  };
  expect(taskVariantConditionError(value)).toBeUndefined();
  expect(taskVariantConditionError({ ...value, scope: "record" })).toBe(
    "Choose a project container for a task workflow condition.",
  );
  for (const groups of [["progress"], ["content", "progress"]] as const)
    expect(taskVariantConditionError({ ...value, groups })).toBe(
      "Choose only content events without field filters for a task workflow condition.",
    );
  expect(taskVariantConditionError({ ...value, taskStatus: "completed" })).toBe(
    "Clear the standard task status condition before choosing a task workflow condition.",
  );
  expect(taskVariantConditionError({ ...value, changedFields: ["title"] })).toBe(
    "Choose only content events without field filters for a task workflow condition.",
  );
});

test("standing records need a specific trigger", () => {
  const record = { scope: "record" as const, standing: true };
  expect(subscriptionConditionError(record)).toBe(
    "Choose the specific events that trigger this instruction.",
  );
  expect(subscriptionConditionError({ ...record, groups: eventGroups })).toBe(
    "Choose the specific events that trigger this instruction.",
  );
  expect(
    subscriptionConditionError({ ...record, groups: ["progress"], changedFields: ["title"] }),
  ).toBe("Choose content changes to use a field filter.");
  expect(
    subscriptionConditionError({ ...record, groups: ["content"], changedFields: ["title"] }),
  ).toBeUndefined();
  expect(subscriptionConditionError({ ...record, standing: false })).toBeUndefined();
});

test("standing conversation conditions cannot filter by task status", () => {
  const watch = { scope: "conversation" as const, standing: true };
  expect(subscriptionConditionError(watch)).toBeUndefined();
  expect(subscriptionConditionError({ ...watch, taskStatus: "completed" })).toBe(
    "Choose a task, a project or the task record type for a task status condition.",
  );
});

test("a task transition cannot be combined with unrelated triggers or record types", () => {
  const task = {
    scope: "type" as const,
    entityTypes: ["task"] as const,
    groups: ["progress"] as const,
    taskStatus: "completed" as const,
    standing: true,
  };
  expect(subscriptionConditionError(task)).toBeUndefined();
  expect(subscriptionConditionError({ ...task, entityTypes: ["company"] })).toBe(
    "Choose a task, a project or the task record type for a task status condition.",
  );
  expect(subscriptionConditionError({ ...task, groups: ["progress", "comments"] })).toBe(
    "Choose only status changes for a task status condition.",
  );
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
