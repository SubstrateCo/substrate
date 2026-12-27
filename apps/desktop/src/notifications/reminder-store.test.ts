import { handleBridge } from "@substrate/contracts/desktop/ipc";
import { defaultMeetingReminderSettings } from "@substrate/contracts/desktop/screen-notifications-ipc";
import { channel, methods } from "@substrate/contracts/desktop/settings-ipc";

import { createReminderStore } from "./reminder-store.ts";
import { afterEach, expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directories: string[] = [];
function file() {
  const directory = mkdtempSync(join(tmpdir(), "reminders-"));
  directories.push(directory);
  return join(directory, "screen-notifications.json");
}
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

test("desktop startup defers loading reminders until first use and reads only once", () => {
  const path = file();
  let checks = 0;
  const store = createReminderStore(path, () => ++checks);
  expect(checks).toBe(0);
  writeFileSync(path, JSON.stringify({ meetingReminders: { enabled: false, leadMinutes: 5 } }));
  expect(store.settings().enabled).toBe(false);
  writeFileSync(path, "{}");
  expect(store.settings().leadMinutes).toBe(5);
});

test("a missing or damaged file falls back to the default settings", () => {
  const path = file();
  expect(createReminderStore(path).settings()).toEqual(defaultMeetingReminderSettings);
  writeFileSync(path, "{not json");
  expect(createReminderStore(path).settings()).toEqual(defaultMeetingReminderSettings);
  for (const meetingReminders of [
    { enabled: false, leadMinutes: 3 },
    { enabled: false, leadMinutes: 7 },
    { enabled: "false", leadMinutes: 5 },
  ]) {
    writeFileSync(path, JSON.stringify({ meetingReminders }));
    expect(createReminderStore(path).settings()).toEqual(defaultMeetingReminderSettings);
  }
});

test("settings, dismissals, and snoozes survive a restart and leave no temporary file", () => {
  const path = file();
  const now = 1_000;
  const store = createReminderStore(path, () => now);
  store.setSettings({ enabled: false, leadMinutes: 5 });
  store.dismiss("meeting:a", 5_000);
  store.snooze("meeting:b", 3_000);
  const restarted = createReminderStore(path, () => now);
  expect(restarted.settings()).toEqual({ enabled: false, leadMinutes: 5 });
  expect(restarted.isDismissed("meeting:a")).toBe(true);
  expect(restarted.snoozedUntil("meeting:b")).toBe(3_000);
  expect(readdirSync(join(path, ".."))).toEqual(["screen-notifications.json"]);
});

test("invalid reminder settings from IPC leave saved settings unchanged", async () => {
  const path = file();
  const store = createReminderStore(path);
  store.setSettings({ enabled: false, leadMinutes: 5 });
  const text = readFileSync(path, "utf8");
  const dispatch = handleBridge(
    channel,
    { setMeetingReminders: methods.setMeetingReminders },
    {
      setMeetingReminders: (value) => ({
        launchAtLogin: false,
        meetingReminders: store.setSettings(value),
      }),
    },
  );
  await rejects(dispatch("setMeetingReminders", { enabled: true, leadMinutes: 3 }), Error);
  expect(store.settings()).toEqual({ enabled: false, leadMinutes: 5 });
  expect(readFileSync(path, "utf8")).toBe(text);
  expect(createReminderStore(path).settings()).toEqual({ enabled: false, leadMinutes: 5 });
});

test("expired entries stop applying and are pruned on the next write", () => {
  const path = file();
  let now = 1_000;
  const store = createReminderStore(path, () => now);
  store.dismiss("meeting:a", 2_000);
  store.snooze("meeting:b", 2_000);
  now = 2_000;
  expect(store.isDismissed("meeting:a")).toBe(false);
  expect(store.snoozedUntil("meeting:b")).toBeNull();
  store.dismiss("meeting:c", 9_000);
  const saved = JSON.parse(readFileSync(path, "utf8"));
  expect(saved.dismissed).toEqual({ "meeting:c": 9_000 });
  expect(saved.snoozed).toEqual({});
});
