import { actorIdentity } from "./identity";
import { expect, test } from "bun:test";

test("an agent keeps its look and never an uploaded picture; an untyped actor is a person", () => {
  expect(
    actorIdentity({ type: "agent", name: "Scout", image: "/a.png", avatar: "100000" }),
  ).toEqual({ kind: "agent", name: "Scout", avatar: "100000" });
  expect(actorIdentity({ type: "agent", name: "Scout" })).toEqual({
    kind: "agent",
    name: "Scout",
    avatar: null,
  });
  expect(actorIdentity({ name: "Ada", image: "/ada.png", avatar: "100000" })).toEqual({
    kind: "person",
    name: "Ada",
    image: "/ada.png",
  });
});

