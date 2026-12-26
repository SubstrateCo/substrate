import { ownedConversationAgent } from "./conversation-agent";
import { expect, test } from "bun:test";

const agent = { type: "agent" as const, ownerUserId: "viewer" };
const otherAgent = { type: "agent" as const, ownerUserId: "other" };
const human = { type: "human" as const, ownerUserId: "viewer" };

test("agent-DM controls belong to the viewer's agent, not another owner or a human", () => {
  const members = [otherAgent, human, agent];
  expect(ownedConversationAgent({ kind: "agent_dm", members }, "viewer")).toBe(agent);
  expect(ownedConversationAgent({ kind: "agent_dm", members }, "missing")).toBeUndefined();
});

test.each(["channel", "dm", "group", "discussion"] as const)(
  "does not expose agent-DM controls for a %s",
  (kind) => {
    expect(ownedConversationAgent({ kind, members: [agent] }, "viewer")).toBeUndefined();
  },
);

test("keeps the first owned agent in membership order", () => {
  const second = { ...agent };
  expect(ownedConversationAgent({ kind: "agent_dm", members: [agent, second] }, "viewer")).toBe(
    agent,
  );
  expect(ownedConversationAgent({ kind: "agent_dm", members: [] }, "viewer")).toBeUndefined();
});
