import { notificationPosition } from "../context/notification-groups.ts";

/** A group read up to `through`, or every group when null. */
export type GroupRead = { groupKey: string; through: string } | null;

export type GroupRow = {
  groupKey: string;
  newestCursor: string;
  count: number;
  unreadCount: number;
  readAt: string | null;
};
type EventRow = { eventCursor: string; readAt: string | null };

export function atOrBefore(cursor: string, through: string) {
  const event = notificationPosition(cursor);
  const cutoff = notificationPosition(through);
  return event.at < cutoff.at || (event.at === cutoff.at && event.id <= cutoff.id);
}

/**
 * A page of groups after a read, as the server will return it: the read groups have no unread
 * events, and an unread-only list drops them.
 */
export function readGroups<T extends GroupRow>(
  items: readonly T[],
  target: GroupRead,
  readAt: string,
  unreadOnly: boolean,
): T[] {
  return items.flatMap((item) => {
    if (
      target &&
      (item.groupKey !== target.groupKey || !atOrBefore(item.newestCursor, target.through))
    )
      return !unreadOnly || item.unreadCount > 0 ? [item] : [];
    return unreadOnly ? [] : [{ ...item, unreadCount: 0, readAt: item.readAt ?? readAt }];
  });
}

/** A group's events after a read: those up to `through`, or all when null, are read. */
export function readEvents<T extends EventRow>(
  items: readonly T[],
  through: string | undefined,
  readAt: string,
): T[] {
  return items.map((item) =>
    !through || atOrBefore(item.eventCursor, through)
      ? { ...item, readAt: item.readAt ?? readAt }
      : item,
  );
}

/**
 * A page of groups after marking one unread through `through`: every event up to it is unread,
 * so the group counts all of them. A read-only list drops it.
 */
export function unreadGroups<T extends GroupRow>(
  items: readonly T[],
  { groupKey, through }: NonNullable<GroupRead>,
  readOnly: boolean,
): T[] {
  return items.flatMap((item) => {
    const next =
      item.groupKey === groupKey && atOrBefore(item.newestCursor, through)
        ? { ...item, unreadCount: item.count, readAt: null }
        : item;
    return !readOnly || next.unreadCount === 0 ? [next] : [];
  });
}

/** A group's events after marking it unread through `through`. */
export function unreadEvents<T extends EventRow>(items: readonly T[], through: string): T[] {
  return items.map((item) =>
    atOrBefore(item.eventCursor, through) ? { ...item, readAt: null } : item,
  );
}
