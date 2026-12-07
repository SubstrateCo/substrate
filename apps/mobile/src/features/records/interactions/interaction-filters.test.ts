import {
  interactionFieldValue,
  interactionFiltersFrom,
  interactionInput,
} from "./interaction-filters";
import { expect, test } from "bun:test";

const base = { days: "30" as const, loggedBy: "me" as const };

test("clearing a required filter keeps its value, and optional filters clear", () => {
  const next = interactionFiltersFrom({ type: ["call"], sourceCalendar: ["c1", "c2"] }, base);
  expect(next).toMatchObject({ days: "30", loggedBy: "me", kind: "call", repeat: false });
  expect(next.sourceCalendars?.sourceCalendarEntityIds).toEqual(["c1", "c2"]);
  expect(interactionFiltersFrom({ period: ["7"] }, next)).toMatchObject({
    days: "7",
    kind: undefined,
  });
});

test("the filter bar shows every set filter and only those", () => {
  expect(interactionFieldValue({ ...base, repeat: true, origin: "manual" })).toEqual({
    period: ["30"],
    loggedBy: ["me"],
    origin: ["manual"],
    frequency: ["repeat"],
  });
});

test("all time asks the server for every interaction, and Anyone drops the logged-by filter", () => {
  const input = interactionInput("o", { days: "all", loggedBy: "anyone" });
  expect(input.allTime).toBe("true");
  expect(input.loggedBy).toBeUndefined();
  expect(interactionInput("o", base).loggedBy).toBe("me");
});
