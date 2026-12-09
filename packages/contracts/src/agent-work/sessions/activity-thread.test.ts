import { activityThreadId } from "./activity-thread";
import { expect, test } from "bun:test";

test("a channel source keeps activity in the channel instead of the session's reply thread", () => {
  expect(activityThreadId("reply-thread", undefined, { threadId: null })).toBeNull();
  expect(activityThreadId("reply-thread", undefined, undefined)).toBe("reply-thread");
  expect(activityThreadId("reply-thread", { threadId: "output-thread" }, { threadId: null })).toBe(
    "output-thread",
  );
});
