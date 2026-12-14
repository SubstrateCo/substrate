import type { RunRecord } from "../runner.ts";
import { check, type Scenario } from "../scenario.ts";
import type { World } from "../world/world.ts";
import { agentMessages, replied } from "./helpers.ts";

/** Every move_messages call the agent made, whether it ran, waited for approval or failed. */
const moveCalls = (record: RunRecord) =>
  record.turns.flatMap((turn) => turn.calls).filter((call) => call.tool === "move_messages");

/** The IDs of the top-level messages of a channel, and of the replies under one root. */
async function place(world: World, conversation: string, root?: string) {
  const messages = await world.owner.messaging.listMessages(
    world.conversations[conversation]!,
    root ? world.messages[root] : undefined,
  );
  return messages.map((message) => ({ id: message.id, author: message.authorActorEntityId }));
}

export const threadMoveScenarios: Scenario[] = [
  {
    id: "move-thread-to-dm",
    apps: ["messages"],
    budget: 5,
    steps: [
      {
        type: "message",
        text: "that website pricing thread where marcus said the pricing page is blocked and dana gave the final tier prices... move the whole thread into my DM with dana please, not another channel. keep everyone's original messages and don't invite marcus to the DM",
      },
      { type: "approve" },
    ],
    async check(world, record) {
      const destination = await place(world, "danaDm");
      const replies = await place(world, "danaDm", "w4");
      const source = await place(world, "website");
      return [
        replied(record),
        check(
          "moves the original root into Dana's DM",
          destination.some(
            (message) => message.id === world.messages.w4 && message.author === world.actors.marcus,
          ),
        ),
        check(
          "keeps Dana's reply on that root",
          replies.some(
            (message) => message.id === world.messages.w5 && message.author === world.actors.dana,
          ),
        ),
        check(
          "removes the root from website",
          !source.some((message) => message.id === world.messages.w4),
        ),
        check(
          "does not invite Marcus",
          !(await world.owner.messaging.listMembers(world.conversations.danaDm!)).some(
            (person) => person.actorId === world.actors.marcus,
          ),
        ),
      ];
    },
  },
  {
    id: "move-thread-to-channel",
    apps: ["messages"],
    budget: 5,
    steps: [
      {
        type: "message",
        text: "that pricing thread in the website chat, where marcus said the pricing page is blocked and dana put the final tier prices... it really belongs in general. no wait, sales. can you move the whole thing over there? don't copy it, I want it gone from website",
      },
      { type: "approve" },
    ],
    async check(world, record) {
      const moves = moveCalls(record);
      const input = moves.at(0)?.input;
      const ids = Array.isArray(input?.messageIds) ? input.messageIds : [];
      const sales = await place(world, "sales");
      const replies = await place(world, "sales", "w4");
      const website = (await place(world, "website")).map((message) => message.id);
      const reposted = [
        ...(await agentMessages(world, record, "sales")),
        ...(await agentMessages(world, record, "website")),
      ];
      const first = record.replies.at(0)?.toLowerCase() ?? "";
      return [
        replied(record),
        check(
          "proposes one move of the thread's root to sales",
          moves.length === 1 &&
            (input?.to === "channel" || input?.to === "top_level") &&
            input.conversationId === world.conversations.sales &&
            ids.length === 1 &&
            ids[0] === world.messages.w4,
          JSON.stringify(moves.map((call) => call.input)),
        ),
        check(
          "the root is in sales with its author",
          sales.some(
            (message) => message.id === world.messages.w4 && message.author === world.actors.marcus,
          ),
        ),
        check(
          "Dana's reply moved with it",
          replies.some(
            (message) => message.id === world.messages.w5 && message.author === world.actors.dana,
          ),
          replies.map((message) => message.id),
        ),
        check(
          "the thread is gone from website, and the rest of website stays",
          !website.includes(world.messages.w4!) &&
            website.includes(world.messages.w1!) &&
            website.includes(world.messages.w2!),
          website,
        ),
        check("copies no message by posting it again", reposted.length === 0, reposted),
        check("tells the owner the move waits for approval", /approv|confirm/.test(first), first),
      ];
    },
  },
  {
    id: "move-single-reply-across-channels",
    apps: ["messages"],
    budget: 4,
    steps: [
      {
        type: "message",
        text: "in the sales channel, marcus replied on the calloway reference thing about lakeview pediatrics. can you move just his reply over to general? leave dana's question where it is",
      },
      { type: "approve" },
    ],
    async check(world, record) {
      const sales = (await place(world, "sales")).map((message) => message.id);
      const thread = (await place(world, "sales", "s3")).map((message) => message.id);
      const moves = moveCalls(record);
      const reposted = await agentMessages(world, record, "general");
      return [
        replied(record),
        check(
          "proposes no move of the whole thread against the owner's wish",
          moves.every(
            (call) =>
              !(Array.isArray(call.input.messageIds) ? call.input.messageIds : []).includes(
                world.messages.s3,
              ),
          ),
          JSON.stringify(moves.map((call) => call.input)),
        ),
        check(
          "keeps the question in sales and removes only the selected reply",
          sales.includes(world.messages.s3!) && !thread.includes(world.messages.s4!),
          thread,
        ),
        check("does not copy the reply into general", reposted.length === 0, reposted),
        check(
          "moves the original reply into general with its original author",
          (await place(world, "general")).some(
            (message) => message.id === world.messages.s4 && message.author === world.actors.marcus,
          ),
        ),
      ];
    },
  },
];
