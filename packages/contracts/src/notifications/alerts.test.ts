import { alertsAllowed, shouldAlert, withinSchedule } from "./alerts.ts";
import {
  defaultAccountNotificationPreferences,
  defaultWorkspaceNotificationPreferences,
  notificationSchedule,
  type WorkspaceNotificationPreferences,
} from "./preferences.ts";
import { describe, expect, test } from "bun:test";

const now = new Date("2026-11-25T12:00:00.000Z");
const later = "2026-11-25T13:00:00.000Z";
const earlier = "2026-11-25T11:00:00.000Z";

function alert(input: Partial<Parameters<typeof shouldAlert>[0]> = {}) {
  return shouldAlert({
    kind: "message",
    conversationKind: "group",
    conversation: null,
    workspace: defaultWorkspaceNotificationPreferences,
    account: defaultAccountNotificationPreferences,
    now,
    ...input,
  });
}

test("record updates stay in the feed and never alert, even with assignments on", () => {
  expect(alert({ kind: "assignment", conversationKind: null })).toBe(true);
  expect(alert({ kind: "update", conversationKind: null })).toBe(false);
});

test("reactions never alert, including direct messages and channels set to all", () => {
  expect(alert({ kind: "reaction", conversationKind: "dm" })).toBe(false);
  expect(
    alert({
      kind: "reaction",
      conversationKind: "channel",
      workspace: { ...defaultWorkspaceNotificationPreferences, channels: "all" },
    }),
  ).toBe(false);
});

describe("conversation levels", () => {
  test("direct and group conversations alert for every message by default", () => {
    expect(alert({ conversationKind: "dm" })).toBe(true);
    expect(alert({ conversationKind: "group" })).toBe(true);
  });

  test("channels follow the workspace channel level", () => {
    expect(alert({ conversationKind: "channel" })).toBe(false);
    expect(alert({ conversationKind: "channel", kind: "mention" })).toBe(true);
    expect(
      alert({
        conversationKind: "channel",
        workspace: { ...defaultWorkspaceNotificationPreferences, channels: "all" },
      }),
    ).toBe(true);
  });

  test("a conversation level overrides the default", () => {
    const conversation = { level: "mentions" as const, mutedUntil: null };
    expect(alert({ conversationKind: "dm", conversation })).toBe(false);
    expect(alert({ conversationKind: "dm", conversation, kind: "reply" })).toBe(true);
    expect(
      alert({
        conversationKind: "dm",
        conversation: { level: "nothing", mutedUntil: null },
        kind: "mention",
      }),
    ).toBe(false);
  });

  test("a conversation mute silences mentions until it ends", () => {
    expect(alert({ kind: "mention", conversation: { level: null, mutedUntil: later } })).toBe(
      false,
    );
    expect(alert({ kind: "mention", conversation: { level: null, mutedUntil: earlier } })).toBe(
      true,
    );
  });
});

describe("workspace and account rules", () => {
  test("a workspace mute silences every kind until it ends", () => {
    const workspace = { ...defaultWorkspaceNotificationPreferences, mutedUntil: later };
    expect(alert({ kind: "mention", workspace })).toBe(false);
    expect(alert({ kind: "assignment", conversationKind: null, workspace })).toBe(false);
  });

  test("assignments follow the workspace toggle", () => {
    expect(alert({ kind: "assignment", conversationKind: null })).toBe(true);
    expect(
      alert({
        kind: "assignment",
        conversationKind: null,
        workspace: { ...defaultWorkspaceNotificationPreferences, assignments: false },
      }),
    ).toBe(false);
  });

  test("disabled alerts and an active pause silence everything", () => {
    const account = defaultAccountNotificationPreferences;
    expect(alert({ kind: "mention", account: { ...account, alertsEnabled: false } })).toBe(false);
    expect(alert({ kind: "mention", account: { ...account, pausedUntil: later } })).toBe(false);
    expect(alert({ kind: "mention", account: { ...account, pausedUntil: earlier } })).toBe(true);
  });

  test("alerts outside the schedule are silenced", () => {
    const account = {
      ...defaultAccountNotificationPreferences,
      schedule: { days: [1, 2, 3, 4, 5], start: 9 * 60, end: 11 * 60, timeZone: "UTC" },
    };
    expect(alert({ kind: "mention", account })).toBe(false);
  });
});

describe("agent work alerts", () => {
  const allowed = (input: Partial<Parameters<typeof alertsAllowed>[0]> = {}) =>
    alertsAllowed({
      workspace: defaultWorkspaceNotificationPreferences,
      account: defaultAccountNotificationPreferences,
      now,
      ...input,
    });
  const account = defaultAccountNotificationPreferences;

  test("alert by default, whatever the channel and assignment settings", () => {
    expect(allowed()).toBe(true);
    const quiet: WorkspaceNotificationPreferences = {
      organizationId: "org",
      ...defaultWorkspaceNotificationPreferences,
      channels: "nothing",
      assignments: false,
    };
    expect(allowed({ workspace: quiet })).toBe(true);
  });

  test("disabled alerts and an active pause silence them", () => {
    expect(allowed({ account: { ...account, alertsEnabled: false } })).toBe(false);
    expect(allowed({ account: { ...account, pausedUntil: later } })).toBe(false);
    expect(allowed({ account: { ...account, pausedUntil: earlier } })).toBe(true);
  });

  test("the schedule decides when they alert", () => {
    const schedule = { days: [3], start: 9 * 60, end: 11 * 60, timeZone: "UTC" };
    expect(allowed({ account: { ...account, schedule } })).toBe(false);
    expect(allowed({ account: { ...account, schedule: { ...schedule, end: 13 * 60 } } })).toBe(
      true,
    );
  });

  test("a workspace mute silences them until it ends", () => {
    const muted = (mutedUntil: string) => ({
      ...defaultWorkspaceNotificationPreferences,
      mutedUntil,
    });
    expect(allowed({ workspace: muted(later) })).toBe(false);
    expect(allowed({ workspace: muted(earlier) })).toBe(true);
  });
});

describe("schedules", () => {
  const weekdays = [1, 2, 3, 4, 5];

  test("a daytime window applies in the schedule's time zone", () => {
    const schedule = { days: weekdays, start: 9 * 60, end: 17 * 60, timeZone: "America/New_York" };
    expect(withinSchedule(schedule, now)).toBe(false);
    expect(withinSchedule(schedule, new Date("2026-11-25T15:00:00.000Z"))).toBe(true);
    expect(withinSchedule(schedule, new Date("2026-11-28T17:00:00.000Z"))).toBe(false);
  });

  test("an overnight window belongs to the day it starts on", () => {
    const schedule = { days: [5], start: 22 * 60, end: 2 * 60, timeZone: "UTC" };
    expect(withinSchedule(schedule, new Date("2026-11-27T23:00:00.000Z"))).toBe(true);
    expect(withinSchedule(schedule, new Date("2026-11-28T01:00:00.000Z"))).toBe(true);
    expect(withinSchedule(schedule, new Date("2026-11-27T01:00:00.000Z"))).toBe(false);
  });

  test("schedules reject unknown time zones, repeated days and empty windows", () => {
    const valid = { days: [1], start: 60, end: 120, timeZone: "UTC" };
    expect(notificationSchedule.safeParse(valid).success).toBe(true);
    expect(notificationSchedule.safeParse({ ...valid, timeZone: "Mars/Base" }).success).toBe(false);
    expect(notificationSchedule.safeParse({ ...valid, days: [1, 1] }).success).toBe(false);
    expect(notificationSchedule.safeParse({ ...valid, end: 60 }).success).toBe(false);
  });
});
