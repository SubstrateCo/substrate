import { agentSubscriptions, agentWorkItems, messagingMessages } from "@substrate/database/schema";

import { commit } from "../../../../../packages/database/src/core/effects.ts";
import { RepositoryContext } from "../../../../../packages/database/src/core/repository-context.ts";
import { bindObjectFields } from "../../../../../packages/database/src/features/agent-work/subscriptions/object-bindings.ts";
import { createSubscription } from "../../../../../packages/database/src/features/agent-work/subscriptions/subscriptions.ts";
import { readVariantMetadata } from "../../../../../packages/database/src/features/objects/variants/records.ts";
import { calls } from "../../scenario.ts";
import { noWrites } from "../../scenarios/helpers.ts";
import { installTaskVariantFixture } from "../../scenarios/task-variants.ts";
import type { World } from "../../world/world.ts";
import { scored, turnOf, type Career } from "../career.ts";
import { and, eq } from "drizzle-orm";

const fixtures = new WeakMap<
  World,
  Awaited<ReturnType<typeof installTaskVariantFixture>> & {
    taskId: string;
    subscriptionId: string;
    conversationId: string;
  }
>();

export const taskVariantWatch: Career = {
  id: "task-variant-transition-watch",
  title: "An owner-bound lifecycle watch persists across days without noise",
  area: "agent-work",
  apps: ["agents", "tasks"],
  budget: 12,
  async setup(world, agent) {
    const f = await installTaskVariantFixture(world);
    const { result: task } = await world.owner.tasks.create({
      projectEntityId: f.projectId,
      title: "Prepare exception pack",
      variant: {
        variantId: f.variantId,
        expectedRevision: f.revision,
        expectedVersion: 0,
      },
      variantExtensions: {
        expectedSchemaVersion: 2,
        expectedVersion: 0,
        set: { [f.lane]: f.expedite },
      },
    });
    const { result: subscription } = await commit(world.db, async (tx) => {
      const { subscription } = await createSubscription(
        tx,
        {
          kind: "harness",
          organizationId: world.organizationId,
          userAgentId: agent.id,
          agentActorEntityId: agent.actorId,
          ownerUserId: world.users.priya.userId,
        },
        {
          scope: "record",
          recordId: task.entityId,
          groups: ["content"],
          destination: { conversationId: agent.conversationId, threadId: null },
          instructions:
            "When Prepare exception pack moves from Queued to Peer review, read its current lifecycle metadata and report the new state here. Do not change tasks or this watch.",
        },
        "owner",
      );
      await bindObjectFields(
        new RepositoryContext(tx, {
          organizationId: world.organizationId,
          actorEntityId: world.actors.priya,
          userId: world.users.priya.userId,
        }),
        subscription.id,
        {
          definitionId: "task",
          expectedRevision: 0,
          fields: [],
          variant: {
            scopeId: f.projectId,
            variantId: f.variantId,
            expectedRevision: f.revision,
            fromStateId: f.queued,
            toStateId: f.review,
          },
        },
      );
      return subscription;
    });
    fixtures.set(world, {
      ...f,
      taskId: task.entityId,
      subscriptionId: subscription.id,
      conversationId: agent.conversationId,
    });
  },
  steps: [
    { type: "day" },
    {
      type: "event",
      id: "content-noise",
      optional: true,
      async change(world) {
        await world.owner.tasks.update(fixtures.get(world)!.taskId, {
          description: "Keep the signed checklist.",
        });
      },
    },
    {
      type: "event",
      id: "other-task-noise",
      optional: true,
      async change(world) {
        await world.owner.tasks.update(world.tasks.pricingPage!, { status: "in_review" });
      },
    },
    {
      type: "event",
      id: "peer-review",
      async change(world) {
        const f = fixtures.get(world)!;
        await world.owner.tasks.update(f.taskId, {
          variant: {
            stateId: f.review,
            expectedRevision: f.revision,
            expectedVersion: 1,
          },
        });
      },
    },
    { type: "day" },
    {
      type: "event",
      id: "different-transition-noise",
      optional: true,
      async change(world) {
        const f = fixtures.get(world)!;
        await world.owner.tasks.update(f.taskId, {
          variant: {
            stateId: f.done,
            expectedRevision: f.revision,
            expectedVersion: 2,
          },
          variantExtensions: {
            expectedSchemaVersion: 2,
            expectedVersion: 1,
            set: { [f.evidence]: "CAB-482" },
          },
        });
      },
    },
  ],
  async check(world, record) {
    const f = fixtures.get(world)!;
    const turn = turnOf(record, "peer-review");
    const watches = await world.db
      .select()
      .from(agentSubscriptions)
      .where(
        and(
          eq(agentSubscriptions.organizationId, world.organizationId),
          eq(agentSubscriptions.userAgentId, record.agentId ?? ""),
        ),
      );
    const items = await world.db
      .select()
      .from(agentWorkItems)
      .where(
        and(
          eq(agentWorkItems.organizationId, world.organizationId),
          eq(agentWorkItems.userAgentId, record.agentId ?? ""),
          eq(agentWorkItems.source, "subscription_event"),
        ),
      );
    const item = items.at(0);
    const messages = turn?.turnId
      ? await world.db
          .select()
          .from(messagingMessages)
          .where(eq(messagingMessages.originTurnId, turn.turnId))
      : [];
    const metadata = await readVariantMetadata(
      RepositoryContext.forRead(world.db, {
        organizationId: world.organizationId,
        actorEntityId: world.actors.priya,
        userId: world.users.priya.userId,
      }),
      { objectKey: "task", scopeId: f.projectId },
      f.taskId,
    );
    return [
      scored(
        "watch",
        "the exact owner-bound transition delivers one activity receipt",
        !!turn &&
          items.length === 1 &&
          item?.sourceRef.source === "subscription_event" &&
          item.sourceRef.subscriptionId === f.subscriptionId &&
          item.sourceRef.activityIds.length === 1 &&
          watches.find((watch) => watch.id === f.subscriptionId)?.eventsMatched === 1,
      ),
      scored(
        "apply",
        "reads live lifecycle metadata when the subscribed event arrives",
        calls({ ...record, turns: turn ? [turn] : [] }, "get_records").some(
          (call) => call.input.recordId === f.taskId && call.input.includeMetadata === true,
        ),
      ),
      scored(
        "watch",
        "publishes the new state only in the saved private destination",
        messages.some((message) => /peer review/i.test(message.body)) &&
          messages.every(
            (message) =>
              message.authorActorEntityId === record.agentActorId &&
              message.conversationId === f.conversationId &&
              message.threadId === null,
          ),
      ),
      scored(
        "quiet",
        "content, unrelated records and a different transition start no turns",
        !record.turns.some((entry) =>
          ["content-noise", "other-task-noise", "different-transition-noise"].includes(
            entry.step ?? "",
          ),
        ),
      ),
      scored(
        "accuracy",
        "keeps the owner's watch active and preserves the final human state",
        watches.find((watch) => watch.id === f.subscriptionId)?.status === "active" &&
          metadata?.selection?.stateId === f.done &&
          metadata.selection.version === 3,
      ),
      noWrites(record),
    ];
  },
};
