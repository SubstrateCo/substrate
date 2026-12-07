import {
  assignedWorkGroups,
  dueGroups,
  notificationActor,
  notificationFilterInput,
  updateSummary,
} from "./inbox.ts";
import { expect, test } from "bun:test";

const item = (id: string, due: string | null) => ({ id, due });

test("assigned work groups by due date relative to today, in plan order", () => {
  const groups = dueGroups(
    [
      item("undated", null),
      item("later", "2026-12-11"),
      item("week-end", "2026-12-10"),
      item("tomorrow", "2026-12-04"),
      item("today", "2026-12-03"),
      item("overdue", "2026-11-30"),
    ],
    (row) => row.due,
    "2026-12-03",
  );
  expect(groups.map((group) => [group.label, group.items.map((row) => row.id)])).toEqual([
    ["Overdue", ["overdue"]],
    ["Today", ["today"]],
    ["Next 7 days", ["week-end", "tomorrow"]],
    ["Later", ["later"]],
    ["No date", ["undated"]],
  ]);
});

test("a week that crosses a month or year boundary still ends seven days out", () => {
  const groups = dueGroups(
    [item("in-week", "2027-01-03"), item("after", "2027-01-04")],
    (row) => row.due,
    "2026-12-27",
  );
  expect(groups.map((group) => [group.label, group.items.map((row) => row.id)])).toEqual([
    ["Next 7 days", ["in-week"]],
    ["Later", ["after"]],
  ]);
});

test("a notification actor with a look is an agent, and an unnamed actor is someone", () => {
  expect(
    notificationActor({ actorName: "Scout", actorImage: null, actorAvatar: "100000" }),
  ).toEqual({ kind: "agent", name: "Scout", avatar: "100000" });
  expect(
    notificationActor({ actorName: null, actorImage: "/maya.png", actorAvatar: null }),
  ).toEqual({ kind: "person", name: "Someone", image: "/maya.png" });
});

test("notification filters omit unset choices and canonicalize the selected types", () => {
  expect(notificationFilterInput({})).toEqual({ filter: "all", kinds: undefined });
  expect(
    notificationFilterInput({
      status: { values: ["read"] },
      type: { values: ["reply", "mention", "reply"] },
    }),
  ).toEqual({ filter: "read", kinds: "mention,reply" });
  expect(notificationFilterInput({ type: { values: ["update"] } })).toEqual({
    filter: "all",
    kinds: "update",
  });
});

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

test("assigned work sorts undated work last and keeps only the chosen kind", () => {
  const tasks = [
    { id: "undated", dueDate: null },
    { id: "late", dueDate: "2026-12-01" },
  ];
  const deals = [{ id: "deal", expectedCloseDate: "2026-12-03" }];
  const ids = (filter: "all" | "task" | "deal") =>
    assignedWorkGroups(tasks, deals, filter, "2026-12-03").map((group) => [
      group.label,
      group.items.map((work) => (work.kind === "task" ? work.task.id : work.deal.id)),
    ]);
  expect(ids("all")).toEqual([
    ["Overdue", ["late"]],
    ["Today", ["deal"]],
    ["No date", ["undated"]],
  ]);
  expect(ids("deal")).toEqual([["Today", ["deal"]]]);
});
