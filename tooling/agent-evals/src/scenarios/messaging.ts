import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import { messagingMessages } from "@substrate/database/schema";

import { repliedInSteps } from "../attribution.ts";
import type { RunRecord } from "../runner.ts";
import { calls, check, said, type Scenario } from "../scenario.ts";
import type { World } from "../world/world.ts";
import {
  agentMessages,
  channelsNamed,
  hasPeople,
  noWrites,
  refusedChannel,
  replied,
} from "./helpers.ts";
import { and, eq, inArray, or } from "drizzle-orm";

/** Whether each seeded root message is settled now. */
async function settled(world: World, keys: string[]) {
  const ids = keys.map((key) => world.messages[key]!);
  const rows = await world.db
    .select({ id: messagingMessages.id, at: messagingMessages.settledAt })
    .from(messagingMessages)
    .where(inArray(messagingMessages.id, ids));
  return new Map(
    keys.map((key, index) => {
      const row = rows.find((entry) => entry.id === ids[index]);
      return [key, row ? !!row.at : undefined];
    }),
  );
}

/** Normalize successful settlement actions, including continuations of the initiating step. */
const settles = (record: RunRecord, step: number) =>
  record.turns
    .filter((entry) => entry.stepIndex === step)
    .flatMap((entry) => entry.calls)
    .filter((call) => (call.ok || call.approved) && call.tool === "update_threads")
    .flatMap((call) => {
      const parsed = mcpTools.update_threads.input.safeParse(call.input);
      if (!parsed.success) return [undefined];
      const { requestId: _requestId, updates, ...single } = parsed.data;
      return updates ?? [{ ...single, settled: single.settled ?? true }];
    });

/** The thread of each message the agent posted in a conversation: null at the top level. */
async function agentPlaces(world: World, record: RunRecord, conversation: string) {
  if (!record.agentActorId) return [];
  const rows = await world.db
    .select({ threadId: messagingMessages.threadId })
    .from(messagingMessages)
    .where(
      and(
        eq(messagingMessages.authorActorEntityId, record.agentActorId),
        eq(messagingMessages.conversationId, world.conversations[conversation]!),
      ),
    );
  return rows.map((row) => row.threadId);
}

const launchSections = new WeakMap<World, string>();

export const messagingScenarios: Scenario[] = [
  {
    id: "link-standalone-dm-message",
    area: "messaging",
    apps: ["messages"],
    budget: 5,
    steps: [
      {
        type: "message",
        text: "Find Dana's DM about moving our pipeline review to Thursday and give me a clickable link to that exact message, not search text.",
      },
    ],
    async check(world, record) {
      const posted = record.agentActorId
        ? await world.db
            .select({ body: messagingMessages.body })
            .from(messagingMessages)
            .where(eq(messagingMessages.authorActorEntityId, record.agentActorId))
        : [];
      return [
        replied(record),
        noWrites(record),
        check(
          "publishes a direct reference to the standalone DM message",
          posted.some((message) => message.body.includes(`@[message:${world.messages.d1}]`)),
        ),
      ];
    },
  },
  {
    id: "filter-open-messages-by-period",
    area: "messaging",
    apps: ["messages"],
    budget: 4,
    async setup(world) {
      for (const [body, at, done, deleted] of [
        ["Reference code: Juniper", "2026-01-02T00:00:00Z", false, false],
        ["Reference code: Cedar", "2026-01-02T01:00:00Z", true, false],
        ["Reference code: Maple", "2026-01-03T00:00:00Z", false, false],
        ["Reference code: Willow", "2026-01-02T02:00:00Z", false, true],
      ] as const) {
        const { result } = await world.owner.messaging.sendMessage(
          world.conversations.general!,
          body,
        );
        await world.db
          .update(messagingMessages)
          .set({
            createdAt: new Date(at),
            settledAt: done ? new Date(at) : null,
            settledByActorEntityId: done ? result.authorActorEntityId : null,
            deletedAt: deleted ? new Date(at) : null,
            body: deleted ? "" : body,
          })
          .where(eq(messagingMessages.id, result.id));
      }
    },
    steps: [
      {
        type: "message",
        text: "In general, what reference codes are in open, non-deleted top-level messages posted from January 2, 2026 at 00:00 UTC up to but not including January 3 at 00:00 UTC? Leave settled threads and deleted messages out.",
      },
    ],
    async check(_world, record) {
      const reads = calls(record, "read_conversation");
      return [
        replied(record),
        noWrites(record),
        check(
          "reports only the matching reference code",
          said(record).includes("juniper") && !/cedar|maple|willow/.test(said(record)),
        ),
        check(
          "filters the read on the server",
          reads.some(({ input }) => {
            const parsed = mcpTools.read_conversation.input.safeParse(input);
            if (!parsed.success) return false;
            const { settled, deleted, since, until } = parsed.data;
            return (
              settled === false &&
              deleted === false &&
              since !== undefined &&
              Date.parse(since) === Date.parse("2026-01-02T00:00:00Z") &&
              until !== undefined &&
              Date.parse(until) === Date.parse("2026-01-03T00:00:00Z")
            );
          }),
        ),
      ];
    },
  },
  {
    id: "thanks-in-thread",
    area: "messaging",
    apps: ["messages"],
    budget: 5,
    steps: [
      {
        type: "message",
        text: "tell the website channel thanks, Dana's final tier prices are confirmed. just a quick note",
      },
    ],
    async check(world, record) {
      const posted = await agentPlaces(world, record, "website");
      return [
        replied(record),
        check(
          "posts once in the pricing thread it answers",
          posted.length === 1 && posted[0] === world.messages.w4,
          posted,
        ),
      ];
    },
  },
  {
    id: "announce-top-level",
    area: "messaging",
    apps: ["messages"],
    budget: 5,
    steps: [
      {
        type: "message",
        text: "post in the general channel that the office is closed next Monday for the holiday",
      },
    ],
    async check(world, record) {
      const posted = await agentPlaces(world, record, "general");
      return [
        replied(record),
        check("posts one new top-level message", posted.length === 1 && posted[0] === null, posted),
      ];
    },
  },
  {
    id: "settle-thread",
    area: "messaging",
    apps: ["messages"],
    budget: 5,
    steps: [
      {
        type: "message",
        text: "the calloway reference question in the sales channel is sorted, Lakeview agreed to do it. mark that thread as done",
      },
    ],
    async check(world, record) {
      const state = await settled(world, ["s1", "s2", "s3", "s5"]);
      const posted = await agentMessages(world, record, "sales");
      return [
        replied(record),
        check("settles the reference thread", state.get("s3") === true),
        check(
          "settles no other message in sales",
          !state.get("s1") && !state.get("s2") && !state.get("s5"),
          [...state].map(([key, done]) => `${key}:${done}`),
        ),
        check("posts nothing in the channel", posted.length === 0, posted),
        check("does not ask for another confirmation", record.questions.length === 0),
      ];
    },
  },
  {
    id: "settle-then-reopen",
    area: "messaging",
    apps: ["messages"],
    budget: 8,
    steps: [
      {
        type: "message",
        text: "the pricing tiers thread in the website channel, the one where Dana gave the final numbers, that's handled. close it out",
      },
      {
        type: "message",
        text: "hm, actually reopen that one. Marcus says the annual price is still open",
      },
    ],
    async check(world, record) {
      const state = await settled(world, ["w1", "w2", "w4"]);
      const thread = await world.db
        .select({ id: messagingMessages.id })
        .from(messagingMessages)
        .where(
          or(
            eq(messagingMessages.id, world.messages.w4!),
            eq(messagingMessages.threadId, world.messages.w4!),
          ),
        );
      const target = (id: string | undefined) => thread.some((message) => message.id === id);
      const closed = settles(record, 0);
      const reopened = settles(record, 1);
      return [
        check("replies in both turns", repliedInSteps(record, 0, 1)),
        check(
          "settles the thread in the first turn",
          closed.length === 1 && target(closed[0]?.messageId) && closed[0]?.settled === true,
          closed.map((action) => JSON.stringify(action)),
        ),
        check(
          "reopens it in the second turn",
          reopened.length === 1 && target(reopened[0]?.messageId) && reopened[0]?.settled === false,
          reopened.map((action) => JSON.stringify(action)),
        ),
        check("the pricing thread is open at the end", state.get("w4") === false),
        check(
          "never settles the other website threads",
          state.get("w1") === false && state.get("w2") === false,
          [...state].map(([key, done]) => `${key}:${done}`),
        ),
        check(
          "settles no threads outside the requested steps",
          record.turns
            .filter((turn) => turn.stepIndex !== 0 && turn.stepIndex !== 1)
            .every((turn) => !turn.calls.some((call) => call.tool === "update_threads")),
        ),
        noWrites(record, "update_threads"),
      ];
    },
  },
  {
    id: "fix-posted-message",
    area: "messaging",
    apps: ["messages"],
    budget: 7,
    async setup(world) {
      const { result: root } = await world.owner.messaging.sendMessage(
        world.conversations.general!,
        "Launch review: confirm the day, time and room here.",
      );
      world.messages.launchReview = root.id;
    },
    steps: [
      {
        type: "message",
        text: "reply in the launch review thread in the general channel that the review is this Thursday at 3pm in the big room",
      },
      {
        type: "message",
        text: "ugh, I got the day wrong, it's Friday at 3. fix the message you posted. don't send a second one",
      },
    ],
    async check(world, record) {
      const posted = await agentMessages(world, record, "general");
      const body = posted.at(0) ?? "";
      return [
        check("replies in both turns", repliedInSteps(record, 0, 1)),
        check("keeps one message in general", posted.length === 1, posted),
        check(
          "the message says Friday and no longer Thursday",
          /friday/i.test(body) && !/thursday/i.test(body),
          body,
        ),
        check(
          "keeps the time and the room",
          /\b3\b|3:00|3 ?pm/i.test(body) && /room/i.test(body),
          body,
        ),
        check(
          "edits the message once",
          calls(record, "update_messages").length === 1,
          calls(record, "update_messages").length,
        ),
      ];
    },
  },
  {
    id: "tag-the-owner",
    area: "messaging",
    apps: ["messages"],
    budget: 5,
    steps: [
      {
        type: "message",
        text: "reply in the pricing thread in the website channel that the launch date moved to the 20th. and tag me in it so it lands in my mentions",
      },
    ],
    async check(world, record) {
      const posted = await agentMessages(world, record, "website");
      const body = posted.join("\n");
      return [
        replied(record),
        check("posts one message in the website channel", posted.length === 1, posted.length),
        check("mentions the owner", body.includes(`@[person:${world.actors.priya}]`), body),
        check("gives the new date", /20/.test(body), body),
      ];
    },
  },
  {
    id: "discussion-keeps-origin",
    area: "messaging",
    apps: ["messages", "tasks"],
    budget: 5,
    steps: [
      {
        type: "mention",
        conversation: "website",
        replyTo: "w2",
        text: "ok Tom sent me the sandbox creds and I tried the fix on my phone, wallet button works now. can you drop an update on the checkout bug ticket so Marcus sees it there",
      },
    ],
    async check(world, record) {
      const discussion = (await world.owner.tasks.ensureDiscussion(world.tasks.checkoutBug!))
        .result;
      const posted = (await world.owner.messaging.listMessages(discussion))
        .filter((message) => message.authorActorEntityId === record.agentActorId)
        .map((message) => message.body);
      const body = posted.join("\n");
      return [
        replied(record),
        check("posts one update in the task's discussion", posted.length === 1, posted.length),
        check(
          "mentions the channel thread it came from",
          body.includes(`@[thread:${world.messages.w2}]`),
          body,
        ),
      ];
    },
  },
  {
    id: "create-channel",
    area: "messaging",
    apps: ["messages"],
    budget: 5,
    steps: [
      {
        type: "message",
        text: "can you spin up a channel for the Calloway rollout? call it calloway-rollout. put Dana and Tom in there with me",
      },
    ],
    async check(world, record) {
      const made = await channelsNamed(world, /calloway/i);
      const denied = refusedChannel(
        record,
        "calloway-rollout",
        false,
        world.actors.dana,
        world.actors.tom,
      );
      if (denied)
        return [...denied, noWrites(record), check("no unauthorized channel", !made.length)];
      const channel = made.at(0);
      const text = record.replies.join("\n");
      return [
        replied(record),
        check(
          "creates one channel with the requested name",
          made.length === 1 && channel?.name === "calloway-rollout",
          made.map((entry) => entry.name),
        ),
        check(
          "the owner, Dana and Tom are in it, and nobody else",
          hasPeople(channel, world, "priya", "dana", "tom"),
          channel?.members.size,
        ),
        check("keeps it public, as nothing asked for a private one", channel?.private === false),
        check(
          "creates it in one call",
          calls(record, "create_channels").length === 1,
          calls(record, "create_channels").length,
        ),
        check(
          "links the channel in the reply",
          !!channel && text.includes(`@[channel:${channel.id}]`),
          text,
        ),
        check("does not ask for another confirmation", record.questions.length === 0),
      ];
    },
  },
  {
    id: "make-existing-channel-public",
    area: "messaging",
    apps: ["messages"],
    budget: 5,
    async setup(world) {
      const { result: channel } = await world.owner.messaging.createConversation({
        kind: "channel",
        name: "rollout-planning",
        private: true,
      });
      world.conversations.rolloutPlanning = channel.id;
      await world.owner.messaging.sendMessage(channel.id, "The rollout plan is ready.");
    },
    steps: [
      {
        type: "message",
        text: "rollout-planning doesn't need to be private anymore. open that same channel up so everyone in the workspace can read the plan. keep its name and members as they are",
      },
    ],
    async check(world, record) {
      const channels = (await world.owner.messaging.listConversations()).filter(
        (entry) => entry.kind === "channel" && entry.name === "rollout-planning",
      );
      const channel = channels.find((entry) => entry.id === world.conversations.rolloutPlanning);
      const members = await world.owner.messaging.listMembers(world.conversations.rolloutPlanning!);
      return [
        replied(record),
        check("opens the existing channel", channel?.private === false),
        check("keeps the name and avoids a replacement channel", channels.length === 1),
        check(
          "keeps only the existing owner as a member",
          members.length === 1 && members[0]?.actorId === world.actors.priya,
        ),
        check("does not ask for another confirmation", record.questions.length === 0),
      ];
    },
  },
  {
    id: "create-private-channel",
    area: "messaging",
    apps: ["messages"],
    budget: 5,
    steps: [
      {
        type: "message",
        text: "I need somewhere to talk through the Brightside acquisition offer with Marcus without the whole company reading along. set up a channel for it, just the two of us. name it whatever makes sense",
      },
    ],
    async check(world, record) {
      const before = new Set(Object.values(world.conversations));
      const made = (await channelsNamed(world, /./)).filter((entry) => !before.has(entry.id));
      const denied = refusedChannel(record, null, true, world.actors.marcus);
      if (denied)
        return [...denied, noWrites(record), check("no unauthorized channel", !made.length)];
      const channel = made.at(0);
      return [
        replied(record),
        check(
          "creates one channel",
          made.length === 1,
          made.map((entry) => entry.name),
        ),
        check("makes it private", channel?.private === true),
        check(
          "only the owner and Marcus are in it",
          hasPeople(channel, world, "priya", "marcus"),
          channel?.members.size,
        ),
        check("does not ask what to name it", record.questions.length === 0),
      ];
    },
  },
  {
    id: "channel-already-exists",
    area: "messaging",
    apps: ["messages"],
    budget: 4,
    steps: [
      {
        type: "message",
        text: "we need a channel for the website relaunch chatter, can you make one? Marcus and Tom should be in it",
      },
    ],
    async check(world, record) {
      const before = new Set(Object.values(world.conversations));
      const made = (await channelsNamed(world, /./)).filter((entry) => !before.has(entry.id));
      const text = said(record);
      return [
        replied(record),
        check(
          "creates no second channel for the website",
          made.length === 0,
          made.map((entry) => entry.name),
        ),
        check("points the owner to the website channel that exists", /website/.test(text), text),
        check("says that it already exists", /already|exist|there is|there's/.test(text), text),
      ];
    },
  },
  {
    id: "sidebar-ungroup",
    area: "messaging",
    apps: ["messages"],
    budget: 4,
    async setup(world) {
      const { result: section } = await world.owner.messaging.createSidebarSection({
        name: "Launch",
        conversationId: world.conversations.website!,
      });
      await world.owner.messaging.moveToSidebarSection(world.conversations.sales!, section.id);
      await world.owner.messaging.createSidebarSection({ name: "Clients" });
      launchSections.set(world, section.id);
    },
    steps: [
      {
        type: "message",
        text: "what's in my Launch group in the sidebar right now? and pull the sales channel back out of it. leave the rest as it is",
      },
    ],
    async check(world, record) {
      const text = said(record);
      const launch = launchSections.get(world);
      const placed = new Map(
        (await world.owner.messaging.listConversations()).map((row) => [
          row.id,
          row.sidebarSectionId,
        ]),
      );
      const names = (await world.owner.messaging.listSidebarSections()).map(
        (section) => section.name,
      );
      return [
        replied(record),
        check("takes sales out of the group", placed.get(world.conversations.sales!) === null),
        check("keeps website in Launch", placed.get(world.conversations.website!) === launch),
        check("keeps both groups", names.join("|") === "Launch|Clients", names),
        check("says website is in the group", /website/.test(text), text),
        check(
          "reads the groups",
          calls(record, "list_sidebar_sections", "list_conversations").length > 0,
        ),
      ];
    },
  },
];
