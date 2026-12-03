import { agentDirectMessage, conversationName, humanMembers } from "./conversations";
import { expect, test } from "bun:test";

test("a record discussion uses its record's title instead of the unnamed fallback", () => {
  expect(
    conversationName({
      kind: "discussion",
      name: null,
      subject: { title: "Ship the launch" },
    }),
  ).toBe("Ship the launch");
});

test("only people with accounts can be chosen as owners", () => {
  expect(
    humanMembers([
      { type: "human", userId: "u1", name: "Ada" },
      { type: "agent", userId: null, name: "Helper" },
    ]),
  ).toEqual([{ userId: "u1", name: "Ada" }]);
});

test("a new message to an agent reuses its joined DM, not a channel it is in", () => {
  const me = { type: "human" as const, userId: "u1", name: "Ada" };
  const helper = { type: "agent" as const, userId: null, agentId: "d1", name: "Helper" };
  const conversations = [
    { id: "channel", kind: "channel" as const, joined: true, members: [me, helper] },
    { id: "ordinary-dm", kind: "dm" as const, joined: true, members: [me, helper] },
    { id: "left", kind: "agent_dm" as const, joined: false, members: [me, helper] },
    { id: "dm", kind: "agent_dm" as const, joined: true, members: [me, helper] },
  ];
  expect(agentDirectMessage(conversations, "d1")?.id).toBe("dm");
  expect(agentDirectMessage(conversations, "d2")).toBeUndefined();
});
