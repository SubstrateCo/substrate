import type { ConversationKind } from "@substrate/contracts/messaging/input";

import { decideOwnerWork, type OwnerWorkDecision, type WorkAuthor } from "./owner-work";
import { expect, test } from "bun:test";

const agent = { actorId: "agent", ownerUserId: "owner", active: true };
const owner: WorkAuthor = { kind: "human", userId: "owner" };
const other: WorkAuthor = { kind: "human", userId: "other" };
const itself: WorkAuthor = { kind: "agent", actorEntityId: "agent" };
const anotherAgent: WorkAuthor = { kind: "agent", actorEntityId: "agent-2" };

const message = (
  author: WorkAuthor,
  conversationKind: ConversationKind,
  mentioned = false,
  disabled: ("mention" | "direct_message")[] = [],
) => ({ type: "message" as const, author, conversationKind, mentioned, disabled });

const allow = (kind: "mention" | "direct_message" | "record"): OwnerWorkDecision => ({
  type: "allow",
  kind,
});
const deny = (reason: Extract<OwnerWorkDecision, { type: "deny" }>["reason"]) => ({
  type: "deny" as const,
  reason,
});

test.each<[string, Parameters<typeof decideOwnerWork>[0], boolean, OwnerWorkDecision]>([
  ["the owner's direct message", message(owner, "agent_dm"), true, allow("direct_message")],
  ["the owner's message in a person DM", message(owner, "dm"), true, allow("direct_message")],
  ["the owner's mention in a channel", message(owner, "channel", true), true, allow("mention")],
  [
    "a mention wins over a direct message",
    message(owner, "agent_dm", true),
    true,
    allow("mention"),
  ],
  [
    "the owner's channel message without a mention",
    message(owner, "channel"),
    true,
    deny("not_triggered"),
  ],
  [
    "the owner's discussion comment without a mention",
    message(owner, "discussion"),
    true,
    deny("not_triggered"),
  ],
  [
    "a mention the owner turned off",
    message(owner, "channel", true, ["mention"]),
    true,
    deny("not_triggered"),
  ],
  [
    "a direct message the owner turned off",
    message(owner, "agent_dm", false, ["direct_message"]),
    true,
    deny("not_triggered"),
  ],
  [
    "a turned-off mention does not fall back to the direct message",
    message(owner, "agent_dm", true, ["mention"]),
    true,
    deny("not_triggered"),
  ],
  ["another person's mention", message(other, "channel", true), true, deny("not_owner")],
  ["another person's direct message", message(other, "agent_dm"), true, deny("not_owner")],
  ["the agent's own message", message(itself, "agent_dm", true), true, deny("own_message")],
  ["another agent's mention", message(anotherAgent, "channel", true), true, deny("agent_author")],
  [
    "the owner's mention of an inactive agent",
    message(owner, "channel", true),
    false,
    deny("not_active"),
  ],
  [
    "another person's mention of an inactive agent",
    message(other, "channel", true),
    false,
    deny("not_owner"),
  ],
  ["the owner made it responsible", { type: "record", changedBy: owner }, true, allow("record")],
  [
    "another person made it responsible",
    { type: "record", changedBy: other },
    true,
    deny("not_owner"),
  ],
  ["it made itself responsible", { type: "record", changedBy: itself }, true, deny("own_change")],
  [
    "another agent made it responsible",
    { type: "record", changedBy: anotherAgent },
    true,
    deny("agent_author"),
  ],
  [
    "the owner made an inactive agent responsible",
    { type: "record", changedBy: owner },
    false,
    deny("not_active"),
  ],
])("%s", (_, cause, active, expected) => {
  expect(decideOwnerWork(cause, { ...agent, active })).toEqual(expected);
});
