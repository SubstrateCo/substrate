import { routineHistorySince } from "./routine-date-range";
import { expect, test } from "bun:test";

test("routine date ranges use local calendar days and include today", () => {
  const now = new Date(2026, 11, 2, 15, 30).getTime();
  expect(routineHistorySince("all", now)).toBeUndefined();
  expect(routineHistorySince("today", now)).toBe(new Date(2026, 11, 2).toISOString());
  expect(routineHistorySince("7d", now)).toBe(new Date(2026, 10, 26).toISOString());
  expect(routineHistorySince("30d", now)).toBe(new Date(2026, 10, 3).toISOString());
});
