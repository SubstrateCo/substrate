import { interactionFiltersFrom, interactionFilterValue } from "./interaction-filters";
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
