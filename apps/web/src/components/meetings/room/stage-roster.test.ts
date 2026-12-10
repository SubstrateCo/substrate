import { stageLimit, updateStageRoster, type StageRoster } from "./stage-roster";
import { expect, test } from "bun:test";

const empty: StageRoster = { ids: [], activity: {}, speaking: [] };
const participants = Array.from({ length: 12 }, (_, index) => ({
  id: `person-${index}`,
  local: index === 0,
  speaking: false,
}));

test("the bounded stage keeps the local and focused participant and promotes a new speaker", () => {
  const before = updateStageRoster(empty, participants, 9, null, 0);
  const speaking = participants.map((p) => ({ ...p, speaking: p.id === "person-11" }));
  const after = updateStageRoster(before, speaking, 9, "person-10", 5_000);
  expect(after.ids).toHaveLength(9);
  expect(after.ids).toContain("person-0");
  expect(after.ids).toContain("person-10");
  expect(after.ids).toContain("person-11");
  const retained = before.ids.filter((id) => after.ids.includes(id));
  expect(after.ids.slice(0, retained.length)).toEqual(retained);
});

test("continued speech does not reshuffle the stage and departed participants leave no history", () => {
  const speaking = participants.map((p) => ({ ...p, speaking: p.id === "person-11" }));
  const before = updateStageRoster(empty, speaking, 5, null, 5_000);
  const after = updateStageRoster(before, speaking, 5, null, 10_000);
  expect(after).toEqual(before);
  const departed = updateStageRoster(
    after,
    participants.filter((p) => p.id !== "person-11"),
    5,
    null,
    15_000,
  );
  expect(departed.ids).not.toContain("person-11");
  expect(departed.activity["person-11"]).toBeUndefined();
  expect(departed.ids).toHaveLength(5);
});

test("stage limits match Meet and ordinary desktop audio-first groups remain fully staged", () => {
  expect(stageLimit(500, false)).toBe(2);
  expect(stageLimit(1_000, true)).toBe(5);
  const limit = stageLimit(1_000, false);
  expect(limit).toBe(9);
  expect(updateStageRoster(empty, participants.slice(0, 6), limit, null, 0).ids).toHaveLength(6);
});
