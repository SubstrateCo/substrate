import { writerHeard } from "./match";
import { expect, test } from "bun:test";

test("subscriptions hear people and other agents without an opt-in or standing instruction", () => {
  const subscription = { agentActorEntityId: "subscriber" };
  expect(writerHeard(subscription, { actorEntityId: "person", kind: "human" })).toBe(true);
  expect(writerHeard(subscription, { actorEntityId: "peer", kind: "agent" })).toBe(true);
});

test("subscriptions suppress the subscriber's own events", () => {
  expect(
    writerHeard(
      { agentActorEntityId: "subscriber" },
      { actorEntityId: "subscriber", kind: "agent" },
    ),
  ).toBe(false);
});
