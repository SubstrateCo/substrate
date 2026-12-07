import { actorIdentity, actorKindLabel, actorLabel } from "./identity";
import { expect, test } from "bun:test";

test("an agent keeps its look and never an uploaded picture; an untyped actor is a person", () => {
  expect(
    actorIdentity({ type: "agent", name: "Scout", image: "/a.png", avatar: "100000" }),
  ).toEqual({ kind: "agent", name: "Scout", avatar: "100000", provider: null });
  expect(actorIdentity({ type: "agent", name: "Scout" })).toEqual({
    kind: "agent",
    name: "Scout",
    avatar: null,
    provider: null,
  });
  expect(
    actorIdentity({ name: "Ada", image: "/ada.png", avatar: "100000", provider: "muse" }),
  ).toEqual({
    kind: "person",
    name: "Ada",
    image: "/ada.png",
  });
});

test("an accessible label names an agent as an agent", () => {
  const scout = actorIdentity({ type: "agent", name: "Scout" });
  expect(actorLabel(scout)).toBe("Scout, Agent");
  expect(actorLabel(scout, "Assigned to Scout")).toBe("Assigned to Scout, Agent");
  expect(actorLabel(actorIdentity({ name: "Ada" }))).toBe("Ada");
  expect(actorLabel(undefined, "Unassigned")).toBe("Unassigned");
});

test("an external assistant is named by its provider, never as a plain agent", () => {
  const nova = actorIdentity({ type: "agent", name: "Nova", provider: "muse" });
  expect(nova).toMatchObject({ kind: "agent", provider: "muse" });
  expect(actorKindLabel(nova)).toBe("Muse assistant");
  expect(actorLabel(nova)).toBe("Nova, Muse assistant");
  expect(actorKindLabel(actorIdentity({ type: "agent", name: "Scout" }))).toBe("Agent");
  expect(actorKindLabel(actorIdentity({ name: "Ada" }))).toBe("Person");
});
