import { wakeKind, wakeSessionKey } from "./wake-kind";
import { expect, test } from "bun:test";

const none = { mentioned: false, directMessage: false, disabled: [] };

test("only a mention or DM wakes the agent, never prior thread participation", () => {
  expect(wakeKind(none)).toBeUndefined();
  expect(wakeKind({ ...none, directMessage: true })).toBe("direct_message");
  expect(wakeKind({ ...none, mentioned: true, directMessage: true })).toBe("mention");
});

test("a disabled trigger stops the wake without falling back to a weaker reason", () => {
  expect(wakeKind({ ...none, mentioned: true, directMessage: true, disabled: ["mention"] })).toBe(
    undefined,
  );
  expect(wakeKind({ ...none, directMessage: true, disabled: ["mention"] })).toBe("direct_message");
  expect(wakeKind({ ...none, disabled: ["thread_reply"] })).toBeUndefined();
});

test("DMs and channels isolate roots and keep replies in the root session", () => {
  const root = { id: "m1", conversationId: "c1", threadId: null };
  const reply = { id: "m2", conversationId: "c1", threadId: "m1" };
  for (const kind of ["dm", "agent_dm", "channel"] as const) {
    expect(wakeSessionKey(kind, reply)).toBe(wakeSessionKey(kind, root));
    expect(wakeSessionKey(kind, { ...root, id: "m3" })).not.toBe(wakeSessionKey(kind, root));
  }
  expect(wakeSessionKey("group", root)).not.toBe(wakeSessionKey("dm", root));
});
