import { outsideDiscussion } from "./outside-discussion";
import { describe, expect, test } from "bun:test";

const own = "task-discussion";
const rows = [
  { messageId: "own-root", conversationId: own, purpose: "discussion" },
  { messageId: "own-reply", conversationId: own, purpose: "mention" },
  { messageId: "other-task", conversationId: "other-task-discussion", purpose: "mention" },
  { messageId: "channel", conversationId: "general", purpose: "source" },
];

describe("related discussions in a record view that shows its own discussion", () => {
  test("leave out every message of the own discussion and keep references from elsewhere", () => {
    expect(outsideDiscussion(rows, { conversationId: own })?.map((row) => row.messageId)).toEqual([
      "other-task",
      "channel",
    ]);
  });

  test("keep every message while the record has no discussion", () => {
    expect(outsideDiscussion(rows, { conversationId: null })).toEqual(rows);
  });

  test("hold the list back while the own discussion is still unknown", () => {
    expect(outsideDiscussion(rows, undefined)).toBeUndefined();
  });
});
