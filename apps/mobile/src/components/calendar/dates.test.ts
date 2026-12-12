import { monthWeeks, occurs, shift } from "./dates";
import { expect, test } from "bun:test";

test("month chips clamp a late date to February and the grid includes the final partial week", () => {
  expect(shift(new Date(2024, 0, 31), 0, 1)).toEqual(new Date(2024, 1, 29));
  const weeks = monthWeeks(new Date(2026, 7, 12));
  expect(weeks[5]?.[1]).toEqual(new Date(2026, 7, 31));
});

test("all-day events follow calendar dates and exclude the provider's end date", () => {
  const event = { allDay: true, startsAt: "2026-03-07T00:00:00Z", endsAt: "2026-03-09T00:00:00Z" };
  expect([6, 7, 8, 9].filter((d) => occurs(event, new Date(2026, 2, d)))).toEqual([7, 8]);
});

test("an overnight meeting ending at midnight does not appear on the following day", () => {
  const event = {
    allDay: false,
    startsAt: new Date(2026, 7, 11, 23).toISOString(),
    endsAt: new Date(2026, 7, 13).toISOString(),
  };
  expect([11, 12, 13].filter((d) => occurs(event, new Date(2026, 7, d)))).toEqual([11, 12]);
});
