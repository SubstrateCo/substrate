import { stageLimit, updateStageRoster, type StageRoster } from "./stage-roster";
import { expect, test } from "bun:test";

const empty: StageRoster = { ids: [], selectedIds: new Set(), activity: {}, speaking: [] };
const participants = Array.from({ length: 12 }, (_, index) => ({
  id: `person-${index}`,
  local: index === 0,
  speaking: false,
}));

test("the bounded stage keeps the local and focused participant and promotes a new speaker", () => {
  const before = updateStageRoster(empty, participants, 9, null);
  const speaking = participants.map((p) => ({ ...p, speaking: p.id === "person-11" }));
  const after = updateStageRoster(before, speaking, 9, "person-10");
  expect(after.ids).toHaveLength(9);
  expect(after.ids).toContain("person-0");
  expect(after.ids).toContain("person-10");
  expect(after.ids).toContain("person-11");
  const retained = before.ids.filter((id) => after.ids.includes(id));
  expect(after.ids.slice(0, retained.length)).toEqual(retained);
});

test("continued speech does not reshuffle the stage and departed participants leave no history", () => {
  const speaking = participants.map((p) => ({ ...p, speaking: p.id === "person-11" }));
  const before = updateStageRoster(empty, speaking, 5, null);
  const after = updateStageRoster(before, speaking, 5, null);
  expect(after).toEqual(before);
  const departed = updateStageRoster(
    after,
    participants.filter((p) => p.id !== "person-11"),
    5,
    null,
  );
  expect(departed.ids).not.toContain("person-11");
  expect(departed.activity["person-11"]).toBeUndefined();
  expect(departed.ids).toHaveLength(5);
});

test("speaker changes read the prior stage once and retain tile order", () => {
  const before = updateStageRoster(empty, participants, 9, null);
  let reads = 0;
  const ids = new Proxy(before.ids, {
    get(target, key) {
      if (typeof key === "string" && /^\d+$/.test(key)) reads++;
      return Reflect.get(target, key);
    },
  });
  const speaking = participants.map((p) => ({ ...p, speaking: p.id === "person-11" }));
  const after = updateStageRoster({ ...before, ids }, speaking, 9, null);
  expect(after.ids).toEqual([...before.ids.slice(0, 8), "person-11"]);
  expect(after.selectedIds).toEqual(new Set(after.ids));
  expect(reads).toBeLessThanOrEqual(ids.length);
});

test("stage limits match Meet and ordinary desktop audio-first groups remain fully staged", () => {
  expect(stageLimit(500, false)).toBe(2);
  expect(stageLimit(1_000, true)).toBe(5);
  const limit = stageLimit(1_000, false);
  expect(limit).toBe(9);
  expect(updateStageRoster(empty, participants.slice(0, 6), limit, null).ids).toHaveLength(6);
});

test("a three-person stage keeps tile positions through roster reorder and focus changes", () => {
  const people = participants.slice(0, 3);
  const before = updateStageRoster(empty, people, stageLimit(1280, false), null);
  const reordered = [people[2]!, people[0]!, people[1]!];
  const focused = updateStageRoster(before, reordered, stageLimit(1280, false), "person-2");
  expect(focused.ids).toEqual(["person-0", "person-1", "person-2"]);
  expect(updateStageRoster(focused, reordered, stageLimit(1280, false), null).ids).toEqual(
    before.ids,
  );
});

test("a narrow stage retains the focused remote participant and restores the full roster", () => {
  const people = participants.slice(0, 3);
  const before = updateStageRoster(empty, people, stageLimit(1280, false), null);
  const narrow = updateStageRoster(before, people, stageLimit(500, false), "person-2");
  expect(narrow.ids).toEqual(["person-0", "person-2"]);
  expect(updateStageRoster(narrow, people, stageLimit(1280, false), null).ids).toEqual([
    "person-0",
    "person-2",
    "person-1",
  ]);
});
