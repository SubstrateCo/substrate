import { notificationActor } from "./inbox-model";
import { expect, test } from "bun:test";

test("a notification actor with a look is an agent, and an unnamed actor is someone", () => {
  expect(
    notificationActor({ actorName: "Scout", actorImage: null, actorAvatar: "100000" }),
  ).toEqual({ kind: "agent", name: "Scout", avatar: "100000", provider: null });
  expect(
    notificationActor({ actorName: null, actorImage: "/maya.png", actorAvatar: null }),
  ).toEqual({ kind: "person", name: "Someone", image: "/maya.png" });
});

test("a notification from an external assistant keeps its provider", () => {
  expect(
    notificationActor({
      actorName: "Nova",
      actorImage: null,
      actorAvatar: "100000",
      actorProvider: "muse",
    }),
  ).toMatchObject({ kind: "agent", provider: "muse" });
});
