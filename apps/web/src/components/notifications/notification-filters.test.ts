import { notificationFilterInput, updateSummary } from "./inbox-model";
import { expect, test } from "bun:test";

test("notification filters omit unset choices and canonicalize the selected types", () => {
  expect(notificationFilterInput({})).toEqual({ filter: "all", kinds: undefined });
  expect(
    notificationFilterInput({
      status: { operator: "is", values: ["read"] },
      type: { operator: "is", values: ["reply", "mention", "reply"] },
    }),
  ).toEqual({ filter: "read", kinds: "mention,reply" });
  expect(notificationFilterInput({ type: { operator: "is", values: ["update"] } })).toEqual({
    filter: "all",
    kinds: "update",
  });
});

test("the Access changes filter includes all three access events", () => {
  expect(notificationFilterInput({ type: { operator: "is", values: ["access"] } })).toEqual({
    filter: "all",
    kinds: "access_granted,access_changed,access_removed,access_requested,access_denied",
  });
});

test("reactions have their own filter and do not read as messages in DMs", () => {
  expect(notificationFilterInput({ type: { operator: "is", values: ["reaction"] } })).toEqual({
    filter: "all",
    kinds: "reaction",
  });
  expect(
    updateSummary({
      kind: "reaction",
      actorName: "Alex",
      reactionEmoji: "👍",
      otherActorCount: 3,
      source: { kind: "dm", name: "Alex" },
    }),
  ).toEqual({ people: "Alex and 3 others", action: "reacted 👍 to your message", place: false });
});
