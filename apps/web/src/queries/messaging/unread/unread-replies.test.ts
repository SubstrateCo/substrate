import { unreadRepliesByThread } from "./unread-replies";
import { expect, test } from "bun:test";

test("counts each thread's unread replies", () => {
  expect(unreadRepliesByThread({ opening: [], live: ["a", "b", "a"], opened: [] })).toEqual(
    new Map([
      ["a", 2],
      ["b", 1],
    ]),
  );
});

test("keeps replies unread on opening after the timeline reads past them", () => {
  expect(unreadRepliesByThread({ opening: ["a", "a"], live: [], opened: [] })).toEqual(
    new Map([["a", 2]]),
  );
});

test("an opened thread keeps only replies that arrived after it was read", () => {
  expect(unreadRepliesByThread({ opening: ["a", "a"], live: [], opened: ["a"] })).toEqual(
    new Map<string, number>(),
  );
  expect(unreadRepliesByThread({ opening: ["a", "a"], live: ["a"], opened: ["a"] })).toEqual(
    new Map([["a", 1]]),
  );
});

test("the open thread has no unread mark", () => {
  expect(
    unreadRepliesByThread({ opening: ["a"], live: ["a", "b"], opened: [], openThreadId: "a" }),
  ).toEqual(new Map([["b", 1]]));
});

test("merges unread counts in order with one pass over opened threads", () => {
  const opening = Array.from({ length: 100 }, (_, i) => `thread-${i}`);
  let reads = 0;
  const opened = opening.slice(0, 50);
  for (const [index, id] of opened.entries())
    Object.defineProperty(opened, index, {
      get() {
        reads++;
        return id;
      },
    });
  const counts = unreadRepliesByThread({
    opening,
    live: ["thread-1", "thread-90", "thread-90"],
    opened,
    openThreadId: "thread-99",
  });
  expect([...counts]).toEqual([
    ["thread-1", 1],
    ["thread-90", 2],
    ...opening
      .slice(50, 99)
      .filter((id) => id !== "thread-90")
      .map((id) => [id, 1]),
  ]);
  expect(reads).toBeLessThanOrEqual(opened.length);
});
