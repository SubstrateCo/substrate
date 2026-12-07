import { calendarHealth } from "./health.ts";
import { calendarAccount, calendarView } from "./test-support.ts";
import { expect, test } from "bun:test";

const settings = (...calendars: ReturnType<typeof calendarView>[]) => ({
  providers: ["google" as const],
  accounts: [calendarAccount({ credentialAccountId: "account", calendars })],
  detachedCalendars: [],
});

test("a healthy or currently syncing calendar shows no warning", () => {
  expect(calendarHealth(settings(calendarView({ name: "Work" })), false)).toBeNull();
  expect(
    calendarHealth(
      settings(calendarView({ name: "Work", syncStatus: "error", syncing: true })),
      false,
    ),
  ).toBeNull();
});

test("a failed sync names the calendar and its reason", () => {
  expect(
    calendarHealth(
      settings(
        calendarView({ name: "Work", syncStatus: "error", syncErrorCode: "provider_unreachable" }),
      ),
      false,
    ),
  ).toEqual({
    message: "Work couldn’t sync. Couldn’t reach Google. Substrate will try again.",
    action: "View sync status",
  });
  expect(
    calendarHealth(
      settings(
        calendarView({ name: "Work", syncStatus: "error" }),
        calendarView({ name: "Home", syncStatus: "error" }),
      ),
      false,
    )?.message,
  ).toBe("2 calendars couldn’t sync. Substrate will try again.");
});

test("a lost connection outranks a failed sync", () => {
  const view = settings(
    calendarView({ name: "Work", syncStatus: "error" }),
    calendarView({ name: "Home", syncStatus: "reauth_required" }),
  );
  expect(calendarHealth(view, false)?.action).toBe("Reconnect calendar");
  expect(calendarHealth(settings(), true)?.action).toBe("Reconnect calendar");
});
