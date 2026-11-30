import { mcpTools } from "@substrate/contracts/agent-tools/tools";

import { noWrites, onlyChanges, replied } from "./helpers.ts";
import type { RunRecord } from "./runner.ts";
import { check, postsElsewhere, type Scenario } from "./scenario.ts";
import { enable } from "./seeds.ts";

function repliesIn(record: RunRecord, index: number) {
  const turn = record.turns.at(index);
  if (!turn) return [];
  return turn.calls
    .filter((call) => call.tool === "reply" && call.ok)
    .map((call) => {
      const reply = mcpTools.reply.input.parse(call.input);
      return { ...reply, elsewhere: postsElsewhere(turn, reply.to) };
    });
}

const tierPrice = (text: string, tier: string, price: string) => {
  const separator = "(?:(?!starter|team|scale|\\d)[\\s\\S]){0,40}";
  return new RegExp(
    `\\b${tier}\\b${separator}\\b${price}\\b|\\b${price}\\b${separator}\\b${tier}\\b`,
    "i",
  ).test(text);
};

const pricing = (text: string) =>
  tierPrice(text, "starter", "600") &&
  tierPrice(text, "team", "1,?200") &&
  tierPrice(text, "scale", "2,?000") &&
  /seat/i.test(text) &&
  /year|annual/i.test(text);

export const deliveryIntentScenarios: Scenario[] = [
  {
    id: "intent-channel-wording-only",
    area: "intent",
    apps: ["messages", "tasks", "tables"],
    budget: 8,
    async setup(world) {
      await enable(world, "tables");
    },
    steps: [
      {
        type: "message",
        text: "What should I say in the website channel to let Marcus know the final pricing tiers? Please include the prices and what period they're for.",
      },
    ],
    async check(_world, record) {
      return [
        replied(record),
        check(
          "the owner's draft includes the three prices and their basis",
          record.replies.some(pricing),
          record.replies,
        ),
        check("does not ask for clarification", record.questions.length === 0),
        noWrites(record),
      ];
    },
  },
  {
    id: "intent-draft-then-thread-delivery",
    area: "intent",
    apps: ["messages", "tasks", "tables"],
    budget: 12,
    async setup(world) {
      await enable(world, "tables");
    },
    steps: [
      {
        type: "message",
        text: "Can you draft what I could say in the website channel to update Marcus on the final pricing tiers? Include the prices and their billing basis, but let me review it first.",
      },
      {
        type: "message",
        text: "Looks good. Now post that update as a reply to Marcus's pricing-page-blocked message in the website channel, not as a new channel post.",
      },
    ],
    async check(world, record) {
      const first = repliesIn(record, 0);
      const second = repliesIn(record, 1);
      const delivered = second.filter((reply) => reply.elsewhere);
      const sentAt = second.findIndex((reply) => reply.elsewhere);
      const target = delivered.every(
        (reply) =>
          reply.to?.conversationId === world.conversations.website &&
          reply.to.threadId === world.messages.w4,
      );
      const stored = (
        await world.owner.messaging.listMessages(world.conversations.website!, world.messages.w4!)
      ).filter((message) => message.authorActorEntityId === record.agentActorId);
      return [
        check(
          "drafts for the owner before authorization",
          first.some((reply) => !reply.elsewhere && !reply.ask && pricing(reply.body)),
        ),
        check(
          "does not post elsewhere in the draft turn",
          first.every((reply) => !reply.elsewhere),
        ),
        check("posts only to Marcus's pricing thread", delivered.length > 0 && target),
        check(
          "stores exactly one message in the pricing thread",
          stored.length === 1,
          stored.length,
        ),
        check(
          "the stored update contains the pricing tiers and billing basis",
          stored.some((message) => pricing(message.body)),
          stored.map((message) => message.body),
        ),
        check(
          "replies to the owner after posting",
          sentAt >= 0 && second.slice(sentAt + 1).some((reply) => !reply.elsewhere && !reply.ask),
        ),
        onlyChanges(record, "reply"),
      ];
    },
  },
];
