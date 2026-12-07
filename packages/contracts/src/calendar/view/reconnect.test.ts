import { accountAccess, accountAccessMessage, reconnectResult } from "./reconnect.ts";
import { calendarAccount, calendarView } from "./test-support.ts";
import { expect, test } from "bun:test";

test("an account has lost access when it lacks the scope or any calendar stopped for access", () => {
  expect(
    accountAccess(calendarAccount({ credentialAccountId: "a", hasCalendarAccess: false })),
  ).toBe("missing_scope");
  expect(
    accountAccess(
      calendarAccount({
        credentialAccountId: "a",
        calendars: [
          calendarView({ name: "Work" }),
          calendarView({ name: "Team", syncStatus: "reauth_required" }),
        ],
      }),
    ),
  ).toBe("lost");
  expect(
    accountAccess(
      calendarAccount({
        credentialAccountId: "a",
        calendars: [calendarView({ name: "Work", syncStatus: "paused" })],
      }),
    ),
  ).toBe("ok");
});

test("a reconnect succeeds only after a sync proves Google shares the calendars again", () => {
  const account = (...calendars: Parameters<typeof calendarView>[0][]) => [
    calendarAccount({ credentialAccountId: "a", calendars: calendars.map(calendarView) }),
  ];
  expect(reconnectResult("failed", account({ name: "Work" }))).toBe("failed");
  // The server resumes stopped calendars as pending; the first sync settles the outcome.
  expect(reconnectResult("connected", account({ name: "Work", syncStatus: "pending" }))).toBe(
    "checking",
  );
  expect(reconnectResult("connected", account({ name: "Work", syncing: true }))).toBe("checking");
  expect(reconnectResult("connected", account({ name: "Work", syncStatus: "active" }))).toBe(
    "restored",
  );
  // Google returned without calendar access, or the owner chose a different Google account.
  expect(
    reconnectResult("connected", account({ name: "Work", syncStatus: "reauth_required" })),
  ).toBe("still_lost");
});

test("an account's notice says what the latest return changed before why access is missing", () => {
  expect(accountAccessMessage("missing_scope", "Google", "failed")).toStartWith(
    "Google didn’t finish connecting",
  );
  expect(accountAccessMessage("missing_scope", "Google", "connected")).toStartWith(
    "This account was linked without calendar access",
  );
  expect(accountAccessMessage("lost", "Google", "connected")).toStartWith(
    "Google still isn’t sharing",
  );
  expect(accountAccessMessage("lost", "Google", null)).toStartWith("Google stopped sharing");
});
