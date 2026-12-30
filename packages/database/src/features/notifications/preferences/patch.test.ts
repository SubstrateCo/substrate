import {
  updateAccountNotificationPreferences,
  updateConversationNotificationPreferences,
  updateWorkspaceNotificationPreferences,
} from "@substrate/contracts/notifications/preferences";
import { utcTimestamp } from "@substrate/contracts/timestamps";

import { RepositoryContext } from "../../../core/repository-context";
import { ValidationError } from "../../../errors";
import { rejection } from "../../../testing/rejection";
import { accountNotificationRepository, notificationPreferencesRepository } from "./preferences";
import { expect, spyOn, test } from "bun:test";
import { drizzle } from "drizzle-orm/postgres-js";

const identity = { organizationId: "org", userId: "owner", actorEntityId: "actor" };
const until = "2026-03-01T12:00:00+02:00";
const schedule = { days: [1, 3], start: 1200, end: 60, timeZone: "Europe/Berlin" };

function fixture() {
  const prepared = new Error("Stopped before execution");
  const queries: { sql: string; params: unknown[] }[] = [];
  const db = drizzle.mock({
    logger: {
      logQuery(sql, params) {
        queries.push({ sql, params });
        throw prepared;
      },
    },
  });
  return {
    account: accountNotificationRepository(db, identity.userId),
    settings: notificationPreferencesRepository(RepositoryContext.forRead(db, identity), identity),
    write: async (operation: Promise<unknown>) => {
      expect(await rejection(operation)).toBe(prepared);
      expect(queries).toHaveLength(1);
      return queries[0]!;
    },
  };
}

test("notification PATCH normalizes one timestamp per body through write preparation", async () => {
  const { organizationId } = identity;
  const runs = spyOn(utcTimestamp._zod, "run");
  try {
    const account = fixture();
    const personal = await updateAccountNotificationPreferences.parseAsync({
      pausedUntil: until,
      schedule,
    });
    const first = await account.write(account.account.update(personal));
    expect(first.params).toContain(10);
    expect(first.params).toContain("owner");
    const workspace = fixture();
    const shared = await updateWorkspaceNotificationPreferences.parseAsync({
      organizationId,
      mutedUntil: until,
    });
    const second = await workspace.write(workspace.settings.updateWorkspace(shared));
    expect(second.params).toContain("org");
    expect(second.params).toContain("owner");
    const conversation = fixture();
    const member = await updateConversationNotificationPreferences.parseAsync({
      organizationId,
      mutedUntil: until,
    });
    const third = await conversation.write(conversation.settings.updateConversation("dm", member));
    expect(third.params).toContain("actor");
    expect(third.params).toContain("dm");
    expect(third.sql).toContain('"left_at" is null');
    for (const query of [first, second, third]) {
      expect(query.params).toContain("2026-03-01T10:00:00.000Z");
    }
    expect(runs).toHaveBeenCalledTimes(3);
  } finally {
    runs.mockRestore();
  }
});

test("notification PATCH keeps direct writes strict and distinguishes clearing from omission", async () => {
  const { account, settings, write } = fixture();
  const forged = { userId: "other" };
  for (const operation of [
    () => account.update({ ...forged, sound: false }),
    () => settings.updateWorkspace({ ...forged, assignments: false }),
    () => settings.updateConversation("dm", { ...forged, level: null }),
    () => account.update({ timeZone: "Mars/Base" }),
    () => account.update({ schedule: { ...schedule, days: [1, 1] } }),
    () => account.update({ schedule: { ...schedule, end: schedule.start } }),
  ]) {
    expect(await rejection(operation())).toBeInstanceOf(ValidationError);
  }
  const query = await write(account.update({ schedule: null, sound: false }));
  const set = query.sql.split("do update set ")[1]?.split(" returning ")[0];
  expect(set).toContain('"schedule_days"');
  expect(set).not.toContain('"paused_until"');
  expect(query.params).toContain(null);
  expect(query.params).toContain(false);
});

test("notification PATCH cannot reuse a modified copy or another scope's validation", async () => {
  const { account, settings, write } = fixture();
  const patch = updateAccountNotificationPreferences.parse({ schedule });
  expect(() => patch.schedule?.days.push(1)).toThrow();
  expect(
    await rejection(account.update({ ...patch, schedule: { ...schedule, days: [1, 1] } })),
  ).toBeInstanceOf(ValidationError);
  const other = updateWorkspaceNotificationPreferences.parse({
    organizationId: "other",
    assignments: false,
    mutedUntil: null,
  });
  expect(await rejection(settings.updateConversation("dm", other))).toBeInstanceOf(ValidationError);
  const query = await write(settings.updateWorkspace(other));
  expect(query.params).toContain("org");
  expect(query.params).not.toContain("other");
});
