import { activityThreadId } from "./activity-thread";
import { expect, test } from "bun:test";

test("a published channel message overrides a threaded source even when its thread ID is null", () => {
  expect(activityThreadId("session", { threadId: null }, { threadId: "source" })).toBeNull();
  expect(activityThreadId("session", null, { threadId: "source" })).toBe("source");
});

test("a channel source keeps activity in the channel instead of the session's reply thread", () => {
  expect(activityThreadId("reply-thread", null, { threadId: null })).toBeNull();
  expect(activityThreadId("reply-thread", null, null)).toBe("reply-thread");
  expect(activityThreadId("reply-thread", { threadId: "output-thread" }, { threadId: null })).toBe(
    "output-thread",
  );
});
