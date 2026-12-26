import { resolveOverlaps, type Watch } from "./overlap";
import { expect, test } from "bun:test";

const channel: Watch = {
  id: "channel",
  agentActorEntityId: "agent",
  scope: "conversation",
  scopeThreadId: null,
  mode: "observation",
  instructions: "Report counts",
  destinationConversationId: "reports",
  destinationThreadId: null,
};
const thread = { ...channel, id: "thread", scopeThreadId: "root" };
const reply = { messageId: "reply" };

function* permutations<T>(values: T[]): Generator<T[]> {
  if (!values.length) yield [];
  for (const [index, value] of values.entries())
    for (const rest of permutations(values.toSpliced(index, 1))) yield [value, ...rest];
}

test("the narrower observation wins only for the same agent and message", () => {
  const matches = [
    { subscription: channel, events: [reply, { messageId: "other" }] },
    { subscription: thread, events: [reply] },
    { subscription: { ...channel, id: "peer", agentActorEntityId: "peer" }, events: [reply] },
  ];
  for (const input of permutations(matches)) {
    const decisions = resolveOverlaps(input);
    expect(
      decisions.flatMap(({ subscription, events }) =>
        events
          .filter(({ decision }) => decision.type === "suppress")
          .map(({ event, decision }) => [subscription.id, event.messageId, decision]),
      ),
    ).toEqual([
      [
        "channel",
        "reply",
        { type: "suppress", reason: "narrower_watch", winningSubscriptionId: "thread" },
      ],
    ]);
  }
});

test("standing instructions beat observations and only collapse identical operations", () => {
  const standing: Watch = { ...channel, mode: "standing" };
  const watches = [
    thread,
    standing,
    { ...thread, id: "narrow", mode: "standing" as const },
    { ...standing, id: "different-action", instructions: "Report blockers" },
    { ...standing, id: "different-place", destinationThreadId: "other" },
  ];
  for (const order of permutations(watches)) {
    const decisions = resolveOverlaps(
      order.map((subscription) => ({ subscription, events: [reply] })),
    );
    expect(
      Object.fromEntries(
        decisions.map(({ subscription, events }) => [subscription.id, events[0]!.decision]),
      ),
    ).toEqual({
      narrow: { type: "deliver" },
      "different-action": { type: "deliver" },
      "different-place": { type: "deliver" },
      channel: { type: "suppress", reason: "narrower_watch", winningSubscriptionId: "narrow" },
      thread: { type: "suppress", reason: "standing_instruction", winningSubscriptionId: "narrow" },
    });
  }
});

test("equal priority operations use a stable winner", () => {
  const watches = ["b", "a"].map((id) => ({ ...channel, id, mode: "standing" as const }));
  for (const order of permutations(watches)) {
    const decisions = resolveOverlaps(
      order.map((subscription) => ({ subscription, events: [reply] })),
    );
    expect(
      decisions.find(({ subscription }) => subscription.id === "b")!.events[0]!.decision,
    ).toEqual({ type: "suppress", reason: "duplicate_operation", winningSubscriptionId: "a" });
  }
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
      .filter(({ events }) => events[0]!.decision.type === "deliver")
      .map(({ subscription }) => subscription.id),
  ).toEqual(["record", "responsible"]);
});
