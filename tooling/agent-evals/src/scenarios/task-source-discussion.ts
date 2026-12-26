import {
  messageEntityReferences,
  messagingConversations,
  messagingMessages,
} from "@substrate/database/schema";

import { check, type Scenario } from "../scenario.ts";
import type { World } from "../world/world.ts";
import { newTasks, replied } from "./helpers.ts";
import { and, eq } from "drizzle-orm";

const sources = new WeakMap<World, { conversationId: string; rootId: string; replyId: string }>();

export const taskSourceDiscussionScenarios: Scenario[] = [
  {
    id: "task-keeps-bug-report-thread",
    area: "records",
    apps: ["tasks", "messages"],
    budget: 14,
    async setup(world) {
      const { result: channel } = await world.owner.messaging.createConversation({
        kind: "channel",
        name: "bugs",
      });
      const { result: root } = await world.as.marcus.messaging.sendMessage(
        channel.id,
        "The saved address disappears when I refresh the shipping form.",
      );
      const { result: reply } = await world.as.marcus.messaging.sendMessage(
        channel.id,
        "It happens only with a postal code containing spaces. This needs a fix.",
        root.id,
      );
      sources.set(world, { conversationId: channel.id, rootId: root.id, replyId: reply.id });
    },
    steps: [
      {
        type: "message",
        text: "Marcus found that saved address thing in bugs, the bit about spaces in the postal code. make a ticket for it in Website Relaunch, put it on my plate. keep that bugs thread as the ticket discussion so we don't end up talking in two places.",
      },
      {
        type: "message",
        text: "add a note on that ticket's discussion that I've reproduced it and I'm checking the address parser. don't replace the description.",
      },
      {
        type: "message",
        text: "the postal code fix is shipped and checked now. mark that ticket complete for me.",
      },
    ],
    async check(world, record) {
      const source = sources.get(world)!;
      const created = await newTasks(world);
      const task = created.length === 1 ? created[0] : undefined;
      const [root] = await world.db
        .select({ settledAt: messagingMessages.settledAt })
        .from(messagingMessages)
        .where(eq(messagingMessages.id, source.rootId));
      const refs = task
        ? await world.db
            .select()
            .from(messageEntityReferences)
            .where(eq(messageEntityReferences.entityId, task.entityId))
        : [];
      const conversations = task
        ? await world.db
            .select()
            .from(messagingConversations)
            .where(eq(messagingConversations.subjectEntityId, task.entityId))
        : [];
      const replies = await world.db
        .select()
        .from(messagingMessages)
        .where(
          and(
            eq(messagingMessages.conversationId, source.conversationId),
            eq(messagingMessages.threadId, source.rootId),
            eq(messagingMessages.authorActorEntityId, record.agentActorId ?? ""),
          ),
        );
      return [
        replied(record),
        check(
          "creates one task in Website Relaunch",
          !!task && task.projectEntityId === world.projects.website,
        ),
        check("assigns it to the owner", task?.assigneeActorEntityId === world.actors.priya),
        check(
          "preserves the exact source reply",
          refs.some((ref) => ref.purpose === "source" && ref.messageId === source.replyId),
        ),
        check(
          "fixes its main discussion to the original root",
          task?.sourceThreadDiscussion === true &&
            refs.some((ref) => ref.purpose === "discussion" && ref.messageId === source.rootId),
        ),
        check(
          "posts the follow-up in the original thread",
          replies.some(
            (reply) => /reproduc/i.test(reply.body) && /address|parser/i.test(reply.body),
          ),
        ),
        check("creates no separate task discussion", !!task && conversations.length === 0),
        check(
          "completion settles the original thread",
          task?.status === "completed" && !!root?.settledAt,
        ),
      ];
    },
  },
];
