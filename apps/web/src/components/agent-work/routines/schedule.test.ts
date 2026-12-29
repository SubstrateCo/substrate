import { describeSchedule, parseSchedule, scheduleCron, timeOptions } from "./schedule";
import { describe, expect, test } from "bun:test";

describe("routine schedules", () => {
  test("multiple checks use a shared minute and show the exact times for review", () => {
    const cron = "0 9,12,15,18 * * *";
    expect(describeSchedule(cron, "short")).toBe("4 times a day");
    expect(describeSchedule(cron)).toBe("Every day at 9:00 AM, 12:00 PM, 3:00 PM and 6:00 PM");
    const schedule = parseSchedule(cron);
    expect(schedule.frequency).toBe("daily");
    expect(scheduleCron({ ...schedule, hours: [9, 15] })).toBe("0 9,15 * * *");
    expect(describeSchedule("30 8,17 * * 1-5")).toBe("Weekdays at 8:30 AM and 5:30 PM");
  });

  test("summarizes weekday lists and keeps advanced expressions out of the list", () => {
    expect(describeSchedule("0 9 * * 1,3,5")).toBe("Mon, Wed and Fri at 9:00 AM");
    expect(describeSchedule("0 9 1 * *", "short")).toBe("Custom schedule");
  });

  test("builder schedules round-trip through cron", () => {
    for (const cron of ["0 9 * * *", "30 17 * * 1-5", "5 8 * * 1", "0 0 * * 0"])
      expect(scheduleCron(parseSchedule(cron))).toBe(cron);
  });

  test("reads Sunday written as 7 as Sunday", () => {
    expect(parseSchedule("0 9 * * 7")).toMatchObject({ frequency: "weekly", cronWeekday: 0 });
  });

  test("keeps schedules the builder can't show as custom cron", () => {
    for (const cron of ["*/15 * * * *", "0 9 1 * *", "0 9 * * 1,3", "0 9-17 * * *", "bad"]) {
      const schedule = parseSchedule(cron);
      expect(schedule.frequency).toBe("custom");
      expect(scheduleCron(schedule)).toBe(cron);
    }
  });

  test("offers every quarter hour and keeps a saved time that is off the grid", () => {
    const grid = timeOptions("09:00");
    expect(grid).toHaveLength(96);
    expect(grid[0]).toEqual({ value: "00:00", label: "12:00 AM" });
    expect(grid.at(-1)).toEqual({ value: "23:45", label: "11:45 PM" });
    const offGrid = timeOptions("08:05");
    expect(offGrid).toHaveLength(97);
    expect(offGrid.map((option) => option.value).indexOf("08:05")).toBe(
      offGrid.map((option) => option.value).indexOf("08:00") + 1,
    );
  });
});
