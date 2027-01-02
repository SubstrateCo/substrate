import { wakeSessionKey } from "./wake-kind";
import { expect, test } from "bun:test";

test("DMs and channels isolate roots and keep replies in the root session", () => {
  const root = { id: "m1", conversationId: "c1", threadId: null };
  const reply = { id: "m2", conversationId: "c1", threadId: "m1" };
  for (const kind of ["dm", "agent_dm", "channel"] as const) {
    expect(wakeSessionKey(kind, reply)).toBe(wakeSessionKey(kind, root));
    expect(wakeSessionKey(kind, { ...root, id: "m3" })).not.toBe(wakeSessionKey(kind, root));
  }
  expect(wakeSessionKey("group", root)).not.toBe(wakeSessionKey("dm", root));
});
