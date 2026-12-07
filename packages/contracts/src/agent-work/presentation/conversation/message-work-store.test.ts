import {
  createAgentWorkStore,
  emptyMessageWork,
  type MessageWork,
  type MessageWorkSource,
} from "./message-work-store";
import { expect, test } from "bun:test";

/** A renderer whose message work comes from a table; `status` lists the shown turn. */
function renderer(work: Record<string, Partial<MessageWork>>, pending: string[] = []) {
  const view = (messageId: string): MessageWork => ({ ...emptyMessageWork, ...work[messageId] });
  return {
    view,
    pendingKey: pending.join("\n"),
    status: (messageId: string) => `${view(messageId).status.length} turns`,
  } satisfies MessageWorkSource & { status: (messageId: string) => string };
}

const messages = Array.from({ length: 100 }, (_, index) => `m${index}`);

function subscribed(store: ReturnType<typeof createAgentWorkStore<ReturnType<typeof renderer>>>) {
  const notified: string[] = [];
  for (const messageId of messages) {
    store.view(messageId);
    store.subscribe(messageId, () => notified.push(messageId));
  }
  return notified;
}

test("an agent status update for one message notifies that message's slots, not all 100", () => {
  const turn = { id: "turn", status: "running" };
  const store = createAgentWorkStore(renderer({ m7: { status: [turn], mood: "working" } }));
  const notified = subscribed(store);
  let everyone = 0;
  store.subscribeAll(() => everyone++);

  // A status refresh builds a new renderer; only m7's turn changed.
  const finished = { id: "turn", status: "completed" };
  store.set(renderer({ m7: { status: [finished], mood: null } }));
  expect(notified).toEqual(["m7"]);
  expect(everyone).toBe(1);
  expect(store.view("m7")).toMatchObject({ mood: null, status: [finished] });
  expect(store.view("m7").renderer?.status("m7")).toBe("1 turns");

  // A renderer with equal work for every message notifies no slot.
  store.set(renderer({ m7: { status: [finished], mood: null } }));
  expect(notified).toEqual(["m7"]);
  expect(everyone).toBe(2);
});

test("a new message with agent work notifies only its own slot", () => {
  const store = createAgentWorkStore(renderer({}));
  const notified = subscribed(store);
  const reply = { id: "reply" };
  store.set(renderer({ m99: { work: [reply] } }, ["m99"]));
  expect(notified).toEqual(["m99"]);
  expect(store.pendingKey()).toBe("m99");
});

test("an unsubscribed message is read again on its next use", () => {
  const store = createAgentWorkStore(renderer({}));
  const stop = store.subscribe("m1", () => {});
  expect(store.view("m1").mood).toBeNull();
  stop();
  store.set(renderer({ m1: { mood: "working" } }));
  expect(store.view("m1").mood).toBe("working");
});
