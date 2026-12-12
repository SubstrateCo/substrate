import { resolveOverlaps, type Watch } from "./overlap";
import { expect, test } from "bun:test";

const channel: Watch = {
  id: "channel",
  agentActorEntityId: "agent",
  scope: "conversation",
  scopeThreadId: null,
  standing: false,
  instructions: "Report counts",
  destinationConversationId: "reports",
  destinationThreadId: null,
};
const thread = { ...channel, id: "thread", scopeThreadId: "root" };
const reply = { messageId: "reply" };

test("the narrower observation wins only for the same agent and message", () => {
  const matches = [
    { subscription: channel, events: [reply, { messageId: "other" }] },
    { subscription: thread, events: [reply] },
    { subscription: { ...channel, id: "peer", agentActorEntityId: "peer" }, events: [reply] },
  ];
  for (const input of [matches, matches.toReversed()]) {
    const decisions = resolveOverlaps(input);
    expect(
      decisions.flatMap(({ subscription, events }) =>
        events
          .filter(({ overlap }) => overlap)
          .map(({ event }) => [subscription.id, event.messageId]),
      ),
    ).toEqual([["channel", "reply"]]);
  }
});

test("standing instructions beat observations and only collapse identical operations", () => {
  const standing = { ...channel, standing: true };
  const watches = [
    thread,
    standing,
    { ...thread, id: "narrow", standing: true },
    { ...standing, id: "different-action", instructions: "Report blockers" },
    { ...standing, id: "different-place", destinationThreadId: "other" },
  ];
  const decisions = resolveOverlaps(
    watches.map((subscription) => ({ subscription, events: [reply] })),
  );
  expect(
    decisions
      .filter(({ events }) => events[0]!.overlap)
      .map(({ subscription }) => subscription.id)
      .sort(),
  ).toEqual(["channel", "thread"]);
});

test("record observations prefer the narrowest scope without suppressing assigned work", () => {
  const scopes = ["type", "container", "record", "responsible"] as const;
  const decisions = resolveOverlaps(
    scopes.map((scope) => ({
      subscription: { ...channel, id: scope, scope },
      events: [{ activityId: "change" }],
    })),
  );
  expect(
    decisions
      .filter(({ events }) => !events[0]!.overlap)
      .map(({ subscription }) => subscription.id),
  ).toEqual(["record", "responsible"]);
});
