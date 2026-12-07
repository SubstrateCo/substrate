import { readEvents, readGroups, unreadGroups, type GroupRow } from "./inbox-reads.ts";
import { expect, test } from "bun:test";

const cursor = (at: string) => JSON.stringify({ at, id: "00000000-0000-4000-8000-000000000001" });
const earlier = cursor("2026-11-10T10:00:00.000001Z");
const later = cursor("2026-11-10T10:00:00.000002Z");
const group = (groupKey: string, newestCursor = earlier): GroupRow => ({
  groupKey,
  newestCursor,
  count: 4,
  unreadCount: 2,
  readAt: null,
});

test("a read clears only its group, and not one that got a newer event after the cutoff", () => {
  const read = readGroups(
    [group("thread:a"), group("thread:b"), group("thread:a", later)],
    { groupKey: "thread:a", through: earlier },
    "2026-11-10T11:00:00.000Z",
    false,
  );
  expect(read.map((item) => item.unreadCount)).toEqual([0, 2, 2]);
  expect(read[0]!.readAt).toBe("2026-11-10T11:00:00.000Z");
});

test("an unread-only list drops read groups, and reading all clears every group", () => {
  const items = [group("thread:a"), group("thread:b", later)];
  expect(readGroups(items, null, "now", true)).toEqual([]);
  expect(readGroups(items, { groupKey: "thread:a", through: earlier }, "now", true)).toEqual([
    items[1]!,
  ]);
});

test("marking unread counts every event again and leaves a read-only list", () => {
  const read = { ...group("thread:a"), unreadCount: 0, readAt: "then" };
  const [unread] = unreadGroups([read], { groupKey: "thread:a", through: earlier }, false);
  expect(unread).toMatchObject({ unreadCount: 4, readAt: null });
  expect(unreadGroups([read], { groupKey: "thread:a", through: earlier }, true)).toEqual([]);
});

test("a group read marks its events up to the cutoff", () => {
  const events: { eventCursor: string; readAt: string | null }[] = [
    { eventCursor: earlier, readAt: null },
    { eventCursor: later, readAt: null },
  ];
  expect(readEvents(events, earlier, "now").map((event) => event.readAt)).toEqual(["now", null]);
});
