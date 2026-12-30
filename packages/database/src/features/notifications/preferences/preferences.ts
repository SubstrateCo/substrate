import {
  defaultAccountNotificationPreferences,
  defaultWorkspaceNotificationPreferences,
  isAccountNotificationPatch,
  isConversationNotificationPatch,
  isWorkspaceNotificationPatch,
  updateAccountNotificationPreferences,
  updateConversationNotificationPreferences,
  updateWorkspaceNotificationPreferences,
  type AccountNotificationPreferences,
  type ConversationNotificationPreferences,
  type NotificationLevel,
  type NotificationSchedule,
  type WorkspaceNotificationPreferences,
} from "@substrate/contracts/notifications/preferences";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { toIsoOrNull } from "../../../core/values";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { messagingParticipants } from "../../messaging/schema";
import { notificationPreferences, notificationWorkspacePreferences } from "./preferences.schema";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { z } from "zod";

const date = (value: string | null) => (value === null ? null : new Date(value));

function scheduleColumns(schedule: NotificationSchedule | null) {
  if (!schedule)
    return { scheduleDays: null, scheduleStart: null, scheduleEnd: null, scheduleTimeZone: null };
  return {
    scheduleDays: schedule.days.reduce((mask, day) => mask | (1 << day), 0),
    scheduleStart: schedule.start,
    scheduleEnd: schedule.end,
    scheduleTimeZone: schedule.timeZone,
  };
}

/** Account columns for a select, read back with `toAccount`. */
export const accountColumns = {
  alertsEnabled: notificationPreferences.alertsEnabled,
  pausedUntil: notificationPreferences.pausedUntil,
  scheduleDays: notificationPreferences.scheduleDays,
  scheduleStart: notificationPreferences.scheduleStart,
  scheduleEnd: notificationPreferences.scheduleEnd,
  scheduleTimeZone: notificationPreferences.scheduleTimeZone,
  preview: notificationPreferences.preview,
  sound: notificationPreferences.sound,
  flash: notificationPreferences.flash,
  timeZone: notificationPreferences.timeZone,
};

/** Workspace columns for a select, read back with `toWorkspace`. */
export const workspaceColumns = {
  channels: notificationWorkspacePreferences.channels,
  mutedUntil: notificationWorkspacePreferences.mutedUntil,
  assignments: notificationWorkspacePreferences.assignments,
};

/** Reads selected account columns. A missing row, such as from a left join, means the defaults. */
export function toAccount(
  row: Omit<typeof notificationPreferences.$inferSelect, "userId"> | null | undefined,
): AccountNotificationPreferences {
  if (!row) return defaultAccountNotificationPreferences;
  const { scheduleDays, scheduleStart, scheduleEnd, scheduleTimeZone } = row;
  return {
    alertsEnabled: row.alertsEnabled,
    pausedUntil: toIsoOrNull(row.pausedUntil),
    schedule:
      scheduleDays !== null &&
      scheduleStart !== null &&
      scheduleEnd !== null &&
      scheduleTimeZone !== null
        ? {
            days: [0, 1, 2, 3, 4, 5, 6].filter((day) => scheduleDays & (1 << day)),
            start: scheduleStart,
            end: scheduleEnd,
            timeZone: scheduleTimeZone,
          }
        : null,
    preview: row.preview,
    sound: row.sound,
    flash: row.flash,
    timeZone: row.timeZone,
  };
}

/** The account's local date now, in its stored zone or UTC. */
export function localToday(userId: string) {
  return sql`(now() AT TIME ZONE coalesce(
    (SELECT ${notificationPreferences.timeZone} FROM ${notificationPreferences}
      WHERE ${notificationPreferences.userId} = ${userId}), 'UTC'))::date`;
}

/** Reads selected workspace columns. A missing row means the defaults. */
export function toWorkspace(
  row:
    | Pick<typeof notificationWorkspacePreferences.$inferSelect, keyof typeof workspaceColumns>
    | null
    | undefined,
) {
  return row
    ? { ...row, mutedUntil: toIsoOrNull(row.mutedUntil) }
    : defaultWorkspaceNotificationPreferences;
}

/** Reads selected conversation columns. Null when the actor is not a live member. */
export function toConversation(
  row: { level: NotificationLevel | null; mutedUntil: Date | null } | null | undefined,
): ConversationNotificationPreferences | null {
  return row ? { level: row.level, mutedUntil: toIsoOrNull(row.mutedUntil) } : null;
}

/** Joins the account's own settings rows; their columns are null when no row exists. */
export function accountJoin(userId: string) {
  return eq(notificationPreferences.userId, userId);
}
export function workspaceJoin(identity: SessionIdentity) {
  return and(
    eq(notificationWorkspacePreferences.organizationId, identity.organizationId),
    eq(notificationWorkspacePreferences.userId, identity.userId),
  );
}

async function readAccountPreferences(db: DatabaseExecutor, userId: string) {
  const [row] = await db
    .select(accountColumns)
    .from(notificationPreferences)
    .where(accountJoin(userId));
  return toAccount(row);
}

async function readWorkspacePreferences(
  db: DatabaseExecutor,
  identity: SessionIdentity,
): Promise<WorkspaceNotificationPreferences> {
  const [row] = await db
    .select(workspaceColumns)
    .from(notificationWorkspacePreferences)
    .where(workspaceJoin(identity));
  return { organizationId: identity.organizationId, ...toWorkspace(row) };
}

const changed = (db: DatabaseExecutor, userId: string) =>
  effectsFor(db).hint({ audience: realtimeKeys.user(userId), domain: "notification-preferences" });

/** Only signups start with full previews. Missing settings on existing accounts stay private. */
export async function initializeNotificationPreviews(db: DatabaseExecutor, userId: string) {
  await db
    .insert(notificationPreferences)
    .values({ userId, preview: "full" })
    .onConflictDoNothing();
}

/** Settings that apply in every workspace of the account. */
export function accountNotificationRepository(db: DatabaseExecutor, userId: string) {
  return {
    get: () => readAccountPreferences(db, userId),
    async update(
      input: z.input<typeof updateAccountNotificationPreferences>,
    ): Promise<AccountNotificationPreferences> {
      const patch = isAccountNotificationPatch(input)
        ? input
        : updateAccountNotificationPreferences.safeParse(input).data;
      if (!patch) throw new ValidationError("Invalid notification settings.");
      const { schedule, pausedUntil, alertsEnabled, preview, sound, flash, timeZone } = patch;
      // Attention computes today in this zone, so PostgreSQL must know it too.
      if (timeZone) {
        const [zone] = await db.execute<{ known: boolean }>(
          sql`SELECT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = ${timeZone}) AS known`,
        );
        if (!zone?.known) throw new ValidationError("Unknown time zone.");
      }
      const values: Partial<typeof notificationPreferences.$inferInsert> = {};
      if (alertsEnabled !== undefined) values.alertsEnabled = alertsEnabled;
      if (preview !== undefined) values.preview = preview;
      if (sound !== undefined) values.sound = sound;
      if (flash !== undefined) values.flash = flash;
      if (timeZone !== undefined) values.timeZone = timeZone;
      if (pausedUntil !== undefined) values.pausedUntil = date(pausedUntil);
      if (schedule !== undefined) Object.assign(values, scheduleColumns(schedule));
      const [row] = await db
        .insert(notificationPreferences)
        .values({ userId, ...values })
        .onConflictDoUpdate({
          target: notificationPreferences.userId,
          set: Object.keys(values).length ? values : { userId },
        })
        .returning(accountColumns);
      changed(db, userId);
      return toAccount(row);
    },
  };
}

/** The account's settings in the scope's workspace and its conversations. */
export function notificationPreferencesRepository(
  ctx: RepositoryContext,
  identity: SessionIdentity,
) {
  const { db } = ctx;
  const conversationColumns = {
    level: messagingParticipants.notificationLevel,
    mutedUntil: messagingParticipants.notificationsMutedUntil,
  };
  async function conversation(conversationId: string) {
    const [row] = await db
      .select(conversationColumns)
      .from(messagingParticipants)
      .where(
        and(
          eq(messagingParticipants.actorEntityId, ctx.scope.actorEntityId),
          eq(messagingParticipants.conversationId, conversationId),
          isNull(messagingParticipants.leftAt),
        ),
      );
    const found = toConversation(row);
    if (!found) throw new AccessDeniedError();
    return found;
  }
  return {
    workspace: () => readWorkspacePreferences(db, identity),
    conversation,
    async updateWorkspace(
      input: Omit<z.input<typeof updateWorkspaceNotificationPreferences>, "organizationId">,
    ): Promise<WorkspaceNotificationPreferences> {
      const patch =
        isWorkspaceNotificationPatch(input) && input.organizationId === identity.organizationId
          ? input
          : updateWorkspaceNotificationPreferences.safeParse({
              ...input,
              organizationId: identity.organizationId,
            }).data;
      if (!patch) throw new ValidationError("Invalid workspace notification settings.");
      const { channels, assignments, mutedUntil } = patch;
      const values: Partial<typeof notificationWorkspacePreferences.$inferInsert> = {};
      if (channels !== undefined) values.channels = channels;
      if (assignments !== undefined) values.assignments = assignments;
      if (mutedUntil !== undefined) values.mutedUntil = date(mutedUntil);
      const [row] = await db
        .insert(notificationWorkspacePreferences)
        .values({ organizationId: identity.organizationId, userId: identity.userId, ...values })
        .onConflictDoUpdate({
          target: [
            notificationWorkspacePreferences.organizationId,
            notificationWorkspacePreferences.userId,
          ],
          set: Object.keys(values).length ? values : { userId: identity.userId },
        })
        .returning(workspaceColumns);
      changed(db, identity.userId);
      return { organizationId: identity.organizationId, ...toWorkspace(row) };
    },
    async updateConversation(
      conversationId: string,
      input: Omit<z.input<typeof updateConversationNotificationPreferences>, "organizationId">,
    ): Promise<ConversationNotificationPreferences> {
      const patch =
        isConversationNotificationPatch(input) && input.organizationId === identity.organizationId
          ? input
          : updateConversationNotificationPreferences.safeParse({
              ...input,
              organizationId: identity.organizationId,
            }).data;
      if (!patch) throw new ValidationError("Invalid conversation notification settings.");
      const { level, mutedUntil } = patch;
      if (level === undefined && mutedUntil === undefined) return conversation(conversationId);
      const values: Partial<typeof messagingParticipants.$inferInsert> = {};
      if (level !== undefined) values.notificationLevel = level;
      if (mutedUntil !== undefined) values.notificationsMutedUntil = date(mutedUntil);
      const [row] = await db
        .update(messagingParticipants)
        .set(values)
        .where(
          and(
            eq(messagingParticipants.conversationId, conversationId),
            eq(messagingParticipants.actorEntityId, ctx.scope.actorEntityId),
            isNull(messagingParticipants.leftAt),
          ),
        )
        .returning(conversationColumns);
      const saved = toConversation(row);
      if (!saved) throw new AccessDeniedError();
      changed(db, identity.userId);
      return saved;
    },
  };
}
