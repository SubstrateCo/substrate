import type { NotificationSchedule } from "./preferences.ts";

/** The schedule that turning Schedule on starts with: weekdays, 9:00 to 18:00. */
export const defaultNotificationSchedule = { days: [1, 2, 3, 4, 5], start: 9 * 60, end: 18 * 60 };

/** The schedule after a change, in the device's time zone; turning it on starts from the default. */
export function changedSchedule(
  current: NotificationSchedule | null,
  change: Partial<Omit<NotificationSchedule, "timeZone">>,
  timeZone: string,
): NotificationSchedule {
  const { days, start, end } = current ?? defaultNotificationSchedule;
  return { days, start, end, ...change, timeZone };
}
