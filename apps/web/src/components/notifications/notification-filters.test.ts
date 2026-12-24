import { notificationFilterInput, updateSummary } from "./inbox-model";
import { taskDisplayFields } from "@/components/tasks/task-fields";
import { expect, test } from "bun:test";

test("task updates keep the actor without revealing a retired status or assignment", () => {
  const item = {
    kind: "update",
    source: { kind: "record", name: "Task" },
    entityType: "task",
    actorName: "Alex",
  } as const;
  for (const change of ["completed", "canceled", "reassigned"] as const) {
    expect(
      updateSummary(
        { ...item, change },
        taskDisplayFields(() => false),
      ),
    ).toEqual({ people: "Alex", action: "updated", place: true });
    expect(
      updateSummary(
        { ...item, change },
        taskDisplayFields(() => true),
      ).action,
    ).toBe(change);
  }
  expect(
    updateSummary(
      { ...item, kind: "assignment" },
      taskDisplayFields(() => false),
    ).action,
  ).toBe("updated");
});

test("notification filters omit unset choices and canonicalize the selected types", () => {
  expect(notificationFilterInput({})).toEqual({ filter: "all", kinds: undefined });
  expect(
    notificationFilterInput({
      status: { operator: "is", values: ["read"] },
      type: { operator: "is", values: ["reply", "mention", "reply"] },
    }),
  ).toEqual({ filter: "read", kinds: "mention,reply" });
  expect(notificationFilterInput({ type: { operator: "is", values: ["update"] } })).toEqual({
    filter: "all",
    kinds: "update",
  });
});

test("the Access changes filter includes all three access events", () => {
  expect(notificationFilterInput({ type: { operator: "is", values: ["access"] } })).toEqual({
    filter: "all",
    kinds: "access_granted,access_changed,access_removed,access_requested,access_denied",
  });
});

test("reactions have their own filter and do not read as messages in DMs", () => {
  expect(notificationFilterInput({ type: { operator: "is", values: ["reaction"] } })).toEqual({
    filter: "all",
    kinds: "reaction",
  });
  expect(
    updateSummary(
      {
        kind: "reaction",
        actorName: "Alex",
        reactionEmoji: "👍",
        otherActorCount: 3,
        source: { kind: "dm", name: "Alex" },
        entityType: null,
      },
      taskDisplayFields(() => false),
    ),
  ).toEqual({ people: "Alex and 3 others", action: "reacted 👍 to your message", place: false });
});
