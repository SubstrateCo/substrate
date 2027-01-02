import { unreadRepliesByThread } from "./unread-replies";
import { expect, test } from "bun:test";

test("counts unread replies per thread and hides only the open thread", () => {
  const replies = ["a", "b", "a", "c", "b"];
  expect([...unreadRepliesByThread(replies, "b")]).toEqual([
    ["a", 2],
    ["c", 1],
  ]);
  expect(unreadRepliesByThread(replies).get("b")).toBe(2);
});
