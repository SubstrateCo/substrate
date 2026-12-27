import {
  formatDateOnly,
  formatDayLabel,
  formatDueDate,
  formatRelativeTime,
  formatShortDate,
  formatTimeZone,
  parseDateOnly,
  toDate,
} from "./date";
import { expect, test } from "bun:test";

const now = new Date(2026, 10, 8, 12, 0).getTime();
const ago = (ms: number) => new Date(now - ms).toISOString();

test("date normalization preserves supported timestamps, including zero", () => {
  const timestamp = Date.UTC(2026, 10, 12, 10, 30);
  expect(toDate(new Date(timestamp))?.getTime()).toBe(timestamp);
  expect(toDate("2026-11-12T10:30:00Z")?.getTime()).toBe(timestamp);
  expect(toDate(timestamp)?.getTime()).toBe(timestamp);
  expect(toDate(0)?.getTime()).toBe(0);
});

test("empty and invalid dates stay missing instead of becoming epoch dates", () => {
  for (const value of [null, undefined, "", "invalid", new Date(NaN), NaN, Infinity, 1e20]) {
    expect(toDate(value)).toBeUndefined();
  }
});

test("recent events use compact relative units", () => {
  expect(formatRelativeTime(ago(30_000), now)).toBe("now");
  expect(formatRelativeTime(ago(5 * 60_000), now)).toBe("5m");
  expect(formatRelativeTime(ago(3 * 3_600_000), now)).toBe("3h");
  expect(formatRelativeTime(ago(6 * 86_400_000), now)).toBe("6d");
});

test("day dividers name today and yesterday, then the weekday and date", () => {
  expect(formatDayLabel(new Date(2026, 10, 8, 0, 5), now)).toBe("Today");
  expect(formatDayLabel(new Date(2026, 10, 7, 23, 59), now)).toBe("Yesterday");
  expect(formatDayLabel(new Date(2026, 10, 2, 9), now)).toBe("Monday, November 2");
  expect(formatDayLabel(new Date(2025, 10, 2, 9), now)).toBe("Sunday, November 2, 2025");
});

test("events a week or older show a date, with the year only outside the current year", () => {
  expect(formatRelativeTime(new Date(2026, 9, 3, 9).toISOString(), now)).toBe("Oct 3");
  expect(formatRelativeTime(new Date(2025, 9, 3, 9).toISOString(), now)).toBe("Oct 3, 2025");
  expect(formatShortDate(new Date(2025, 9, 3, 9), now)).toBe("Oct 3, 2025");
});

test("due dates read relative to today and mark late work", () => {
  expect(formatDueDate("2026-11-08", now)).toMatchObject({ label: "Today", state: "today" });
  expect(formatDueDate("2026-11-09", now)).toMatchObject({
    label: "Tomorrow",
    state: "tomorrow",
  });
  expect(formatDueDate("2026-11-04", now)).toMatchObject({ label: "Nov 4", state: "overdue" });
  expect(formatDueDate("2026-12-01", now)).toMatchObject({ label: "Dec 1", state: "upcoming" });
  expect(formatDueDate("not a date", now)).toBeUndefined();
});

test("a stored calendar date does not shift to the previous day", () => {
  expect(parseDateOnly("2026-11-04")?.getDate()).toBe(4);
});

test("impossible date-only values cannot roll into another date or due-date label", () => {
  for (const value of [
    "2026-02-31",
    "2026-02-29",
    "1900-02-29",
    "2026-04-31",
    "2026-00-12",
    "2026-13-01",
    "2026-01-00",
  ]) {
    expect(parseDateOnly(value)).toBeUndefined();
    expect(formatDueDate(value, now)).toBeUndefined();
  }
});

test("date-only parsing preserves leap days and years below 100", () => {
  for (const [value, year, month, day] of [
    ["2024-02-29", 2024, 1, 29],
    ["2000-02-29", 2000, 1, 29],
    ["0096-02-29", 96, 1, 29],
  ] as const) {
    const date = parseDateOnly(value)!;
    expect([date.getFullYear(), date.getMonth(), date.getDate()]).toEqual([year, month, day]);
    expect(date.getHours()).toBe(0);
  }
});

test("date-only query inputs use the local calendar date with padded month and day", () => {
  expect(formatDateOnly(new Date(2026, 0, 4, 0, 5))).toBe("2026-01-04");
  expect(formatDateOnly(new Date(2026, 10, 21, 23, 55))).toBe("2026-11-21");
});

test("a time-zone list builds one formatter per zone, however often it renders", () => {
  const zones = ["America/Toronto", "Europe/Paris", "Asia/Tokyo", "Pacific/Kiritimati"];
  const Original = Intl.DateTimeFormat;
  let built = 0;
  // Counts constructions; formatting itself goes to the real implementation.
  Intl.DateTimeFormat = new Proxy(Original, {
    construct(target, args: ConstructorParameters<typeof Original>) {
      built++;
      return new target(...args);
    },
  });
  try {
    const at = new Date("2026-06-01T12:00:00Z");
    const first = zones.map((zone) => formatTimeZone(zone, at));
    for (let render = 0; render < 100; render++) for (const zone of zones) formatTimeZone(zone, at);
    expect(built).toBeLessThanOrEqual(zones.length);
    expect(first).toEqual([
      "America / Toronto · UTC−4",
      "Europe / Paris · UTC+2",
      "Asia / Tokyo · UTC+9",
      "Pacific / Kiritimati · UTC+14",
    ]);
  } finally {
    Intl.DateTimeFormat = Original;
  }
});
