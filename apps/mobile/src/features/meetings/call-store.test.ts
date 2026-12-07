import { createCallStore } from "./call-store";
import { expect, test } from "bun:test";

const channel = { organizationId: "org", conversationId: "channel" };

function store() {
  const started: string[] = [];
  const stopped: string[] = [];
  const calls = createCallStore({
    start: ({ scope }) => {
      const session = `${scope.conversationId}:${scope.threadId ?? ""}`;
      started.push(session);
      return session;
    },
    stop: (session) => stopped.push(session),
  });
  return { calls, started, stopped };
}

test("a live call keeps running until the person leaves it; another call cannot replace it", () => {
  const { calls, started } = store();
  expect(calls.open({ scope: channel })).toBe("opened");
  expect(calls.open({ scope: channel, callId: "call" })).toBe("current");
  expect(calls.open({ scope: { ...channel, threadId: "thread" } })).toBe("busy");
  expect(calls.open({ scope: { ...channel, conversationId: "other" } })).toBe("busy");
  expect(started).toEqual(["channel:"]);
  expect(calls.get()?.scope).toEqual(channel);
});

test("leaving stops the call's media once, and the next call starts fresh", () => {
  const { calls, stopped } = store();
  const changes: number[] = [];
  calls.subscribe(() => changes.push(calls.get()?.key ?? 0));
  calls.open({ scope: channel });
  calls.close();
  calls.close();
  expect(stopped).toEqual(["channel:"]);
  calls.open({ scope: { ...channel, threadId: "thread" } });
  expect(changes).toEqual([1, 0, 2]);
});
