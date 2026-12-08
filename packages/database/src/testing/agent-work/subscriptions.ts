import { sessionKeys } from "@substrate/contracts/agent-work";

import type { AgentRef } from "../../features/agent-work/queue/sessions";
import {
  createSubscription,
  type NewSubscription,
  type SubscriptionCaller,
  type SubscriptionRow,
} from "../../features/agent-work/subscriptions/subscriptions";
import { agentSubscriptions, agentWorkItems } from "../../schema";
import type { setupDatabase } from "../database/database";
import { hostFixture } from "./host";
import type { TurnSpec } from "./turns";
import { asc, eq } from "drizzle-orm";

type Fixture = ReturnType<typeof setupDatabase>;

/** Alice's agent with a DM, a project with a task, and helpers to subscribe and read its queue. */
export async function subscriptionFixture(f: Fixture) {
  const x = await hostFixture(f);
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Launch" });
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Ship" });
  const agentRef: AgentRef = {
    organizationId: f.orgA,
    userAgentId: x.agent.agentId,
    agentActorEntityId: x.agent.actorId,
    ownerUserId: "alice",
  };
  const subscribe = async (
    input: NewSubscription,
    caller: SubscriptionCaller = "owner",
    agent: AgentRef = agentRef,
  ) =>
    (await x.run((tx) => createSubscription(tx, { ...agent, kind: "harness" }, input, caller)))
      .subscription;
  const items = () =>
    f.db
      .select()
      .from(agentWorkItems)
      .where(eq(agentWorkItems.source, "subscription_event"))
      .orderBy(asc(agentWorkItems.createdAt), asc(agentWorkItems.id));
  const reload = async (subscription: Pick<SubscriptionRow, "id">) => {
    const [row] = await f.db
      .select()
      .from(agentSubscriptions)
      .where(eq(agentSubscriptions.id, subscription.id));
    return row!;
  };
  const turnIn = (subscription: Pick<SubscriptionRow, "id">): TurnSpec => ({
    key: sessionKeys.subscription(subscription.id),
    kind: "unattended",
    origin: null,
    destination: { conversationId: x.dm.id, threadId: null },
  });
  return { ...x, alice, project, task, agentRef, subscribe, items, reload, turnIn };
}

/**
 * The subscription fixture with a public channel in Alice's workspace, a helper that subscribes
 * Alice's agent to a conversation, and one that posts as a person or as an agent.
 */
export async function conversationSubscriptionFixture(f: Fixture) {
  const x = await subscriptionFixture(f);
  const channel = await f
    .messaging("alice")
    .createConversation({ kind: "channel", name: "launch" });
  const subscribeTo = (
    conversationId: string = channel.id,
    options: Partial<NewSubscription> = {},
    caller: SubscriptionCaller = "owner",
  ) =>
    x.subscribe(
      { scope: "conversation", conversationId, instructions: "Follow the channel.", ...options },
      caller,
    );
  const post = (
    author: { userId: string; actorEntityId?: string },
    body: string,
    threadId?: string,
    conversationId: string = channel.id,
  ) =>
    f
      .messaging(author.userId, f.orgA, author.actorEntityId)
      .sendMessage(conversationId, body, threadId);
  return { ...x, channel, subscribeTo, post };
}
