import { calendarEventRange } from "./calendar/input.ts";
import { notificationPosition } from "./context/notification-groups.ts";
import { utcTimestamp } from "./timestamps.ts";
import { expect, test } from "bun:test";

const organizationId = "00000000-0000-4000-8000-000000000001";

test("timestamp inputs normalize explicit offsets to UTC", () => {
  expect(utcTimestamp.parse("2026-11-22T16:00:00-05:00")).toBe("2026-11-22T21:00:00.000Z");
});

test("timestamp inputs reject wall clocks without a zone and date-only values", () => {
  for (const value of ["2026-11-22T16:00:00", "2026-11-22", "not-a-date"])
    expect(utcTimestamp.safeParse(value).success).toBe(false);
});

test("notification cursor normalization retains PostgreSQL microsecond precision", () => {
  const position = (at: string) => notificationPosition(JSON.stringify({ at, id: organizationId }));
  expect(position("2026-11-22T16:00:00.000001-05:00").at).toBe("2026-11-22T21:00:00.000001Z");
  expect(position("2026-11-22T21:00:00.000002Z").at).toBe("2026-11-22T21:00:00.000002Z");
});

test("calendar ranges reach services as UTC", () => {
  const range = { from: "2026-11-22T16:00:00-05:00", until: "2026-11-22T17:00:00-05:00" };
  expect(calendarEventRange.parse({ organizationId, ...range })).toMatchObject({
    from: "2026-11-22T21:00:00.000Z",
    until: "2026-11-22T22:00:00.000Z",
  });
});
