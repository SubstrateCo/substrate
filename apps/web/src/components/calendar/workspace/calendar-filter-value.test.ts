import { hiddenCalendarsFrom, visibleCalendarsValue } from "./calendar-filter-value";
import type { CalendarGroup } from "@/lib/calendar/groups";
import { calendarView } from "@/lib/calendar/test-support";
import { describe, expect, test } from "bun:test";

const groups: CalendarGroup[] = [
  {
    key: "a",
    label: "a@example.com",
    provider: "google",
    calendars: [calendarView({ name: "Work", entityId: "work" })],
  },
  {
    key: "b",
    label: "b@example.com",
    provider: "google",
    calendars: [calendarView({ name: "Home", entityId: "home" })],
  },
];

describe("visible calendar filter", () => {
  test("the default explicitly selects all shown calendars", () => {
    expect(visibleCalendarsValue(new Set(), groups)).toEqual({
      calendar: { operator: "is", values: ["work", "home"] },
    });
  });

  test("the pill names the shown calendar rather than the hidden calendar", () => {
    expect(visibleCalendarsValue(new Set(["home", "removed"]), groups)).toEqual({
      calendar: { operator: "is", values: ["work"] },
    });
    expect(hiddenCalendarsFrom({ calendar: { operator: "is", values: ["work"] } }, groups)).toEqual(
      new Set(["home"]),
    );
  });

  test("clearing the filter shows every calendar", () => {
    expect(hiddenCalendarsFrom({}, groups)).toEqual(new Set());
  });

  test("hiding every calendar remains explicit and round trips", () => {
    const hidden = new Set(["work", "home"]);
    const value = visibleCalendarsValue(hidden, groups);
    expect(value).toEqual({ calendar: { operator: "is not", values: ["work", "home"] } });
    expect(hiddenCalendarsFrom(value, groups)).toEqual(hidden);
  });

  test("no connected calendars leaves no filter", () => {
    expect(visibleCalendarsValue(new Set(), [])).toEqual({});
  });
});
