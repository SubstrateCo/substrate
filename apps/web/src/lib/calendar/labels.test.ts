import type { AttendeeRole } from "@substrate/contracts/calendar";

import {
  calendarActions,
  lastSyncedLabel,
  pastYearAvailable,
  sortAttendees,
  syncSummary,
} from "./labels";
import { calendarView } from "./test-support";
import { expect, test } from "bun:test";

const now = new Date(2026, 10, 22, 12, 0);
const minutesFromNow = (minutes: number) =>
  new Date(now.getTime() + minutes * 60_000).toISOString();

test("the sync summary says what the sync is doing and what happens next", () => {
  const calendar = (overrides: Parameters<typeof calendarView>[0]) =>
    syncSummary(calendarView(overrides), now);
  expect(
    calendar({ name: "Work", lastSyncedAt: minutesFromNow(-3), nextSyncAt: minutesFromNow(2) }),
  ).toEqual({ text: "Last synced 3m ago", detail: "Next sync in 2 min", tone: "default" });
  // A scheduled sync that changed nothing sends no update, so its passed time counts as a sync.
  expect(
    calendar({ name: "Work", lastSyncedAt: minutesFromNow(-13), nextSyncAt: minutesFromNow(-8) }),
  ).toEqual({ text: "Last synced 3m ago", detail: "Next sync in 2 min", tone: "default" });
  expect(calendar({ name: "Work", syncing: true, syncStatus: "error" }).text).toBe("Syncing now…");
  expect(
    calendar({
      name: "Work",
      syncStatus: "error",
      syncErrorCode: "provider_http_503",
      nextSyncAt: minutesFromNow(-1),
    }),
  ).toEqual({
    text: "Google had a temporary problem.",
    detail: "Retrying in a moment",
    tone: "warning",
  });
  expect(
    calendar({
      name: "Work",
      syncStatus: "pending",
      syncWindowStart: new Date(2025, 10, 22).toISOString(),
    }),
  ).toEqual({ text: "Next sync imports events since Nov 22, 2025", tone: "default" });
  // The account's notice warns about lost access, so the row stays quiet.
  expect(calendar({ name: "Work", syncStatus: "reauth_required" })).toEqual({
    text: "Resumes after you reconnect Google.",
    tone: "default",
  });
  // A paused calendar keeps its old schedule fields, but no sync is coming.
  expect(calendar({ name: "Work", syncStatus: "paused", nextSyncAt: minutesFromNow(2) })).toEqual({
    text: "Paused. Events don’t update until you resume.",
    tone: "default",
  });
});

test("the past year is offered until both start dates reach back a year", () => {
  const yearAgo = new Date(now.getTime() - 365 * 86_400_000).toISOString();
  const recent = new Date(2026, 10, 1).toISOString();
  const offered = (overrides: Partial<Parameters<typeof calendarView>[0]>) =>
    pastYearAvailable(
      calendarView({
        name: "Work",
        interactionsFrom: recent,
        syncWindowStart: recent,
        ...overrides,
      }),
      now,
    );
  expect(offered({})).toBe(true);
  expect(offered({ interactionsFrom: yearAgo })).toBe(true);
  expect(offered({ interactionsFrom: yearAgo, syncWindowStart: yearAgo })).toBe(false);
  expect(offered({ syncStatus: "paused" })).toBe(false);
  expect(offered({ syncStatus: "reauth_required" })).toBe(false);
});

test("guests list the organizer first and declined guests last", () => {
  const guest = (displayName: string, role: AttendeeRole, isOrganizer = false) => ({
    displayName,
    email: `${displayName.toLowerCase()}@example.test`,
    role,
    isOrganizer,
  });
  const sorted = sortAttendees([
    guest("Declined", "declined"),
    guest("Room", "resource"),
    guest("Member", "member"),
    guest("Outside", "new_contact"),
    guest("You", "self"),
    guest("Organizer", "member", true),
  ]);
  expect(sorted.map((attendee) => attendee.displayName)).toEqual([
    "Organizer",
    "You",
    "Outside",
    "Member",
    "Room",
    "Declined",
  ]);
});

test("guests in one group sort by name with numbers in natural order", () => {
  const sorted = sortAttendees(
    ["Guest 11", "guest 2", "Guest 1"].map((displayName) => ({
      displayName,
      email: "guest@example.test",
      role: "new_contact" as const,
      isOrganizer: false,
    })),
  );
  expect(sorted.map((attendee) => attendee.displayName)).toEqual([
    "Guest 1",
    "guest 2",
    "Guest 11",
  ]);
});

test("last synced reads as elapsed time, then as a date", () => {
  const now = new Date(2026, 10, 22, 12, 0);
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();
  expect(lastSyncedLabel(null, now)).toBe("Not synced yet");
  expect(lastSyncedLabel(ago(0), now)).toBe("Last synced just now");
  expect(lastSyncedLabel(ago(5), now)).toBe("Last synced 5m ago");
  expect(lastSyncedLabel(ago(60 * 3), now)).toBe("Last synced 3h ago");
  expect(lastSyncedLabel(new Date(2026, 10, 2).toISOString(), now)).toBe("Last synced Nov 2");
});

test("a paused calendar resumes, and a disconnected one only reconnects while its account is linked", () => {
  expect(calendarActions({ syncStatus: "paused", credentialAccountId: "a" })).toMatchObject({
    pause: false,
    resume: true,
    disconnect: true,
  });
  expect(calendarActions({ syncStatus: "active", credentialAccountId: "a" })).toMatchObject({
    pause: true,
    resume: false,
    reconnect: false,
  });
  expect(calendarActions({ syncStatus: "disconnected", credentialAccountId: "a" })).toEqual({
    pause: false,
    resume: false,
    backfill: false,
    disconnect: false,
    reconnect: true,
    sync: false,
  });
  expect(calendarActions({ syncStatus: "disconnected", credentialAccountId: null }).reconnect).toBe(
    false,
  );
});
