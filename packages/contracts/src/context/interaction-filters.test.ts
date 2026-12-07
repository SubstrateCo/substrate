import {
  interactionDay,
  interactionFiltersFrom,
  interactionFilterValue,
  interactionScopeMode,
  interactionScopeValue,
  interactionWindow,
} from "./interaction-filters.ts";
import { describe, expect, test } from "bun:test";

const is = (value: string) => ({ operator: "is" as const, values: [value] });

describe("interactionFilterValue", () => {
  test("shows the period and scope, and omits unset optional filters", () => {
    expect(interactionFilterValue({ days: "7", scope: "linked", repeat: false })).toEqual({
      period: is("7"),
      scope: is("linked"),
    });
  });

  test("maps 2+ interactions to the frequency filter", () => {
    expect(interactionFilterValue({ days: "all", repeat: true }).frequency).toEqual(is("repeat"));
  });
});

describe("interactionFiltersFrom", () => {
  test("reads each clause back into the filters", () => {
    const filters = {
      days: "30",
      kind: "call",
      origin: "calendar_event",
      repeat: true,
      scope: "linked",
    } as const;
    expect(interactionFiltersFrom(interactionFilterValue(filters), { days: "7" })).toEqual({
      ...filters,
      sourceCalendars: {},
    });
  });

  test("keeps the current required choices when their clauses are missing", () => {
    expect(interactionFiltersFrom({}, { days: "all", scope: "related" })).toEqual({
      days: "all",
      kind: undefined,
      origin: undefined,
      repeat: false,
      scope: "related",
      sourceCalendars: {},
    });
  });

  test("reads the logged-by choice and keeps the current one when its clause is missing", () => {
    const current = { days: "30", loggedBy: "me" } as const;
    expect(interactionFiltersFrom({ loggedBy: is("anyone") }, current).loggedBy).toBe("anyone");
    expect(interactionFiltersFrom({ loggedBy: is("someone") }, current).loggedBy).toBe("me");
    expect(interactionFiltersFrom({}, current).loggedBy).toBe("me");
  });

  test("drops values the data layer does not support", () => {
    const filters = interactionFiltersFrom(
      { period: is("90"), type: is("fax"), origin: is("import"), scope: is("everyone") },
      { days: "30", scope: "related" },
    );
    expect(filters).toMatchObject({
      days: "30",
      kind: undefined,
      origin: undefined,
      scope: "related",
    });
  });
});

test("calendar and numeric count clauses preserve zero and inclusive range bounds", () => {
  const filters = {
    days: "all" as const,
    sourceCalendars: { sourceCalendarEntityIds: ["work", "team"] },
    countOperator: "between" as const,
    count: 0,
    countUntil: 3,
  };
  const value = interactionFilterValue(filters);
  expect(value.sourceCalendar).toEqual({ operator: "is", values: ["work", "team"] });
  expect(value.count).toEqual({ operator: "between", values: ["0", "3"] });
  expect(interactionFiltersFrom(value, filters)).toMatchObject(filters);
});

test("an excluded calendar becomes an exclusion and clears the included calendars", () => {
  const next = interactionFiltersFrom(
    {
      period: { operator: "is", values: ["30"] },
      sourceCalendar: { operator: "is not", values: ["personal"] },
    },
    { days: "30", sourceCalendars: { sourceCalendarEntityIds: ["work"] } },
  );
  expect(next.sourceCalendars).toEqual({
    sourceCalendarEntityIds: undefined,
    excludedSourceCalendarEntityIds: ["personal"],
  });
  expect(interactionFilterValue(next).sourceCalendar).toEqual({
    operator: "is not",
    values: ["personal"],
  });
});

test("removing optional filters clears their query parameters", () => {
  const next = interactionFiltersFrom(
    { period: { operator: "is", values: ["30"] } },
    {
      days: "30",
      sourceCalendars: { sourceCalendarEntityIds: ["calendar"] },
      countOperator: "equal to",
      count: 2,
    },
  );
  expect(next.sourceCalendars).toEqual({
    sourceCalendarEntityIds: undefined,
    excludedSourceCalendarEntityIds: undefined,
  });
  expect(next.countOperator).toBeUndefined();
  expect(next.count).toBeUndefined();
  expect(next.countUntil).toBeUndefined();
});

describe("interaction scope", () => {
  test("a chosen scope selects its timeline mode", () => {
    expect(interactionScopeMode(interactionScopeValue("participants"), "linked")).toBe(
      "participants",
    );
  });

  test("a missing or unknown scope keeps the current mode", () => {
    expect(interactionScopeMode({}, "linked")).toBe("linked");
    expect(
      interactionScopeMode({ scope: { operator: "is", values: ["everyone"] } }, "participants"),
    ).toBe("participants");
  });
});

describe("interaction calendar periods", () => {
  test("the 30-day window ends with today and includes empty calendar days", () => {
    const { period, dates } = interactionWindow("workspace", 30, new Date(2026, 0, 10, 12));
    expect(dates).toHaveLength(30);
    expect(dates[0]).toBe("2025-12-12");
    expect(dates.at(-1)).toBe("2026-01-10");
    expect(new Date(period.until)).toEqual(new Date(2026, 0, 11));
  });

  for (const day of ["2026-03-08", "2026-11-01", "2026-12-31"]) {
    test(`the selected day uses local midnights across calendar and daylight-saving boundaries: ${day}`, () => {
      const { period } = interactionWindow("workspace", 30);
      const selected = interactionDay(period, day);
      const [year, month, date] = day.split("-").map(Number);
      expect(selected).toEqual({
        ...period,
        from: new Date(year!, month! - 1, date!).toISOString(),
        until: new Date(year!, month! - 1, date! + 1).toISOString(),
      });
    });
  }
});
