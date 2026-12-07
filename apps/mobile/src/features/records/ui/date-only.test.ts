import { dateOnlyToDate, dateToDateOnly } from "./date-only";
import { describe, expect, test } from "bun:test";

describe("date-only values", () => {
  test("a stored day round-trips through the picker's local date", () => {
    const date = dateOnlyToDate("2026-03-08");
    expect(date?.getHours()).toBe(0);
    expect(date && dateToDateOnly(date)).toBe("2026-03-08");
  });

  test("a picked date keeps its local calendar day late in the evening", () => {
    expect(dateToDateOnly(new Date(2026, 11, 31, 23, 59))).toBe("2026-12-31");
  });

  test("an empty or impossible day has no date", () => {
    expect(dateOnlyToDate("")).toBeNull();
    expect(dateOnlyToDate("2026-02-30")).toBeNull();
  });
});
