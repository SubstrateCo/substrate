import { durationExpiration, endOfMonthDate, expirationThroughDate } from "./routine-ending";
import { expect, test } from "bun:test";

test("a duration is elapsed days, including across daylight saving", () => {
  expect(durationExpiration(2, Date.parse("2026-03-28T09:00:00Z"))).toBe(
    "2026-03-30T09:00:00.000Z",
  );
});

test("a selected date includes its whole local day across daylight saving", () => {
  expect(expirationThroughDate("2026-03-29", "Europe/Berlin")).toBe("2026-03-29T22:00:00.000Z");
  expect(expirationThroughDate("2026-10-25", "Europe/Berlin")).toBe("2026-10-25T23:00:00.000Z");
  expect(expirationThroughDate("2026-12-31", "Asia/Kolkata")).toBe("2026-12-31T18:30:00.000Z");
});

test("end of month uses the routine's local month and handles leap years", () => {
  expect(endOfMonthDate("Asia/Kolkata", Date.parse("2026-11-30T20:00:00Z"))).toBe("2026-12-31");
  expect(endOfMonthDate("UTC", Date.parse("2028-02-10T00:00:00Z"))).toBe("2028-02-29");
});

test("finding the end of a local day reuses the zone formatter", () => {
  const Original = Intl.DateTimeFormat;
  let built = 0;
  Intl.DateTimeFormat = new Proxy(Original, {
    construct(target, args: ConstructorParameters<typeof Original>) {
      built++;
      return new target(...args);
    },
  });
  try {
    expect(expirationThroughDate("2026-03-07", "America/New_York")).toBe(
      "2026-03-08T05:00:00.000Z",
    );
    expect(expirationThroughDate("2026-03-08", "America/New_York")).toBe(
      "2026-03-09T04:00:00.000Z",
    );
    expect(built).toBeLessThanOrEqual(1);
  } finally {
    Intl.DateTimeFormat = Original;
  }
});
