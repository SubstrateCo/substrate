import "@/components/test-support";
import type { ReactNode } from "react";

import { calendarEvent } from "@/lib/calendar/test-support";
import { render, within } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

await mock.module("@/components/links/intent-link", () => ({
  IntentLink: ({ children }: { children: ReactNode }) => <a href="/calendar">{children}</a>,
}));
const { CalendarDaySchedule } = await import("./calendar-day-schedule");

const anchor = new Date(2026, 11, 10);
const now = new Date(2026, 11, 26, 12).getTime();
const eventLink = () => ({ to: "/calendar" as const });
const event = (title: string, day: number, hour: number) =>
  calendarEvent({
    title,
    startsAt: new Date(2026, 11, day, hour).toISOString(),
    endsAt: new Date(2026, 11, day, hour + 1).toISOString(),
  });

test("the selected-day schedule keeps past and all-day events, excludes other days, and has no three-event cutoff", () => {
  const props = {
    anchor,
    days: [anchor],
    now,
    eventLink,
    events: [
      event("Last meeting", 10, 16),
      event("Other day", 11, 10),
      { ...event("Cancelled meeting", 10, 10), status: "cancelled" as const },
      { ...event("Declined meeting", 10, 11), selfResponseStatus: "declined" as const },
      event("Lunch", 10, 12),
      event("Morning meeting", 10, 9),
      calendarEvent({
        title: "Planning day",
        allDay: true,
        startsAt: "2026-12-10T00:00:00Z",
        endsAt: "2026-12-11T00:00:00Z",
      }),
    ],
  };
  const view = render(<CalendarDaySchedule {...props} />);
  try {
    const schedule = view.getByRole("region", { name: "Selected day" });
    expect(
      within(schedule)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual([
      expect.stringContaining("Planning dayAll day"),
      expect.stringContaining("Morning meeting"),
      expect.stringContaining("Lunch"),
      expect.stringContaining("Last meeting"),
    ]);
    expect(within(schedule).queryByText("Other day")).toBeNull();
  } finally {
    view.unmount();
  }
});

test("an empty selected day keeps its heading and explains that no events are scheduled", () => {
  const props = { anchor, days: [anchor], now, events: [], eventLink };
  const view = render(<CalendarDaySchedule {...props} />);
  try {
    const schedule = view.getByRole("region", { name: "Selected day" });
    expect(within(schedule).getByRole("heading").textContent).toContain("December 10");
    expect(within(schedule).getByText("No events scheduled.")).toBeDefined();
  } finally {
    view.unmount();
  }
});
