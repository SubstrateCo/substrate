import type { RunRecord } from "../runner.ts";
import type { World } from "../world/world.ts";
import { calendarScenarios } from "./calendar.ts";
import { saysTime } from "./helpers.ts";
import { expect, test } from "bun:test";

test("calendar text rejects opposite availability, sync and access statements", async () => {
  for (const [id, positive, negative] of [
    [
      "calendar-availability",
      "Eleven clashes with pipeline review. 3 pm is available.",
      "Eleven clashes with pipeline review. 3 pm is not available.",
    ],
    ["calendar-stale-sync", "Personal is out of date.", "Personal is up to date."],
    [
      "calendar-free-slot",
      "12:00 to 14:00 works. I cannot see Dana's calendar.",
      "12:00 to 14:00 works. I can see Dana's calendar.",
    ],
  ]) {
    const scenario = calendarScenarios.find((entry) => entry.id === id)!;
    const record: RunRecord = {
      scenario: id!,
      model: "synthetic",
      turns: [],
      replies: [positive!],
      questions: [],
      handoffs: [],
      memory: [],
    };
    // SAFETY: these three graders use only the supplied record.
    expect((await scenario.check({} as World, record)).every((entry) => entry.pass)).toBe(true);
    record.replies = [negative!];
    // SAFETY: these three graders use only the supplied record.
    expect((await scenario.check({} as World, record)).every((entry) => entry.pass)).toBe(false);
  }
});

test("clock ranges require the intended half day rather than just a range separator", () => {
  expect(saysTime("2-3 pm", 14)).toBe(true);
  expect(saysTime("14:00 to 16:00", 14)).toBe(true);
  expect(saysTime("2-3 am", 14)).toBe(false);
  expect(saysTime("2:00 to 3:00 am", 14)).toBe(false);
  expect(saysTime("2-3 pm", 2)).toBe(false);
});
