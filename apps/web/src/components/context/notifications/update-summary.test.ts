import { updateSummary } from "./inbox-model";
import { expect, test } from "bun:test";

type Update = Parameters<typeof updateSummary>[0];
const update = (overrides: Partial<Update>): Update => ({
  kind: "mention",
  actorName: "Ana Ruiz",
  source: { kind: "channel", name: "launch" },
  ...overrides,
});

test("an update says what happened and where, without naming a place for direct messages", () => {
  expect(updateSummary(update({}))).toEqual({
    people: "Ana Ruiz",
    action: "mentioned you in",
    place: true,
  });
  expect(updateSummary(update({ kind: "reply" })).action).toBe("replied in a thread in");
  expect(updateSummary(update({ kind: "message" })).action).toBe("posted in");
  expect(updateSummary(update({ kind: "message", source: { kind: "dm", name: "Ana" } }))).toEqual({
    people: "Ana Ruiz",
    action: "sent you a message",
    place: false,
  });
  expect(
    updateSummary(update({ kind: "assignment", source: { kind: "record", name: "Task" } })),
  ).toEqual({ people: "Ana Ruiz", action: "assigned you", place: true });
});

test("a record update says how the record changed", () => {
  const record = { source: { kind: "record" as const, name: "Task" } };
  const action = (change: Update["change"]) =>
    updateSummary(update({ kind: "update", ...record, change })).action;
  expect(action("completed")).toBe("completed");
  expect(action("canceled")).toBe("canceled");
  expect(action("won")).toBe("marked as won");
  expect(action("lost")).toBe("marked as lost");
  expect(action("reassigned")).toBe("reassigned");
  expect(action("updated")).toBe("updated");
  expect(updateSummary(update({ kind: "update", ...record, change: "won" })).place).toBe(true);
});

test("a grouped update counts the other people and names an unknown actor someone", () => {
  expect(updateSummary(update({ otherActorCount: 1 })).people).toBe("Ana Ruiz and 1 other");
  expect(updateSummary(update({ otherActorCount: 3 })).people).toBe("Ana Ruiz and 3 others");
  expect(updateSummary(update({ actorName: null })).people).toBe("Someone");
});

test("access notices describe sharing, level changes and removal, not assignments", () => {
  const source = { kind: "record" as const, name: "Project" };
  expect(updateSummary(update({ source, kind: "access_granted" }))).toMatchObject({
    action: "shared",
    suffix: "with you",
    place: true,
  });
  expect(updateSummary(update({ source, kind: "access_changed" })).action).toBe(
    "changed your access to",
  );
  expect(updateSummary(update({ source, kind: "access_removed" })).action).toBe(
    "removed your access to",
  );
});
