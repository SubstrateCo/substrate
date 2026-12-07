import { formatShortDate } from "@substrate/contracts/format/date";

import { formatValue } from "./format";
import { expect, test } from "bun:test";

test("numbers follow their format, and values that do not fit the format show as text", () => {
  expect(formatValue(0.25, "percent")).toBe(
    new Intl.NumberFormat(undefined, { style: "percent" }).format(0.25),
  );
  expect(formatValue(1200, "currency", { currency: "USD", decimals: 0 })).toBe(
    new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: 0,
      minimumFractionDigits: 0,
    }).format(1200),
  );
  expect(formatValue("n/a", "number")).toBe("n/a");
  expect(formatValue(["Lead", "Won"])).toBe("Lead, Won");
  expect(formatValue(null)).toBe("");
});

test("a date-only value shows the same calendar day in every time zone", () => {
  expect(formatValue("2026-03-01", "date")).toBe(formatShortDate(new Date(2026, 2, 1)));
});
