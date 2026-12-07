import { changedSchedule } from "./schedule.ts";
import { expect, test } from "bun:test";

test("turning the schedule on starts from weekdays 9:00 to 18:00 in the device's zone", () => {
  expect(changedSchedule(null, {}, "Europe/Paris")).toEqual({
    days: [1, 2, 3, 4, 5],
    start: 540,
    end: 1080,
    timeZone: "Europe/Paris",
  });
});

test("a change keeps the other fields and moves the schedule to the device's zone", () => {
  const current = { days: [0, 6], start: 600, end: 120, timeZone: "Asia/Tokyo" };
  expect(changedSchedule(current, { start: 660 }, "America/New_York")).toEqual({
    days: [0, 6],
    start: 660,
    end: 120,
    timeZone: "America/New_York",
  });
});
