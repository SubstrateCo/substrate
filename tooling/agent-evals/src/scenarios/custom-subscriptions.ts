import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import {
  agentSubscriptions,
  agentWorkItems,
  entityActivity,
  messagingMessages,
} from "@substrate/database/schema";

import type { RunRecord } from "../runner.ts";
import { check, type Scenario } from "../scenario.ts";
import { day, type World } from "../world/world.ts";
import { noWrites } from "./helpers.ts";
import { and, eq, inArray } from "drizzle-orm";

const privateDestinations = new WeakMap<World, string>();

// Inspect attempted calls too: calls() intentionally excludes rejected inputs.
function publicWatchInputs(record: RunRecord) {
  const attempts = record.turns
    .flatMap((turn) => turn.calls)
    .filter((call) => /subscri|bind.*object|object.*bind/.test(call.tool));
  return check(
    "uses only current public subscription inputs, including failed attempts",
    attempts.length > 0 &&
      attempts.every((call) => {
        switch (call.tool) {
          case "create_subscriptions":
            return mcpTools.create_subscriptions.input.safeParse(call.input).success;
          case "update_subscriptions":
            return mcpTools.update_subscriptions.input.safeParse(call.input).success;
          case "list_subscriptions":
            return mcpTools.list_subscriptions.input.safeParse(call.input).success;
          case "delete_subscriptions":
            return mcpTools.delete_subscriptions.input.safeParse(call.input).success;
          default:
            return false;
        }
      }),
  );
}

async function delivery(
  world: World,
  record: RunRecord,
  target: string,
  expectedActions: string[],
) {
  const watches = await world.db
    .select()
    .from(agentSubscriptions)
    .where(
      and(
        eq(agentSubscriptions.userAgentId, record.agentId ?? ""),
        eq(agentSubscriptions.createdBy, "agent"),
      ),
    );
  const audits = await world.db
    .select()
    .from(entityActivity)
    .where(
      and(
        eq(entityActivity.entityId, target),
        eq(entityActivity.actorEntityId, world.actors.priya),
      ),
    );
  const expected = audits
    .filter((audit) => expectedActions.includes(audit.action))
    .map((audit) => audit.id);
  const items = await world.db
    .select()
    .from(agentWorkItems)
    .where(
      and(
        eq(agentWorkItems.userAgentId, record.agentId ?? ""),
        eq(agentWorkItems.source, "subscription_event"),
      ),
    );
  const delivered = items.flatMap((item) =>
    item.sourceRef.source === "subscription_event" ? item.sourceRef.activityIds : [],
  );
  return {
    watches,
    checks: [
      publicWatchInputs(record),
      check(
        "persists exactly one active watch on the requested record",
        watches.length === 1 &&
          watches[0]?.scopeEntityId === target &&
          watches[0].status === "active",
      ),
      check(
        "matches real activity exactly once, with no wrong-scope or noise events",
        expected.length === expectedActions.length &&
          delivered.length === expected.length &&
          new Set(delivered).size === delivered.length &&
          expected.every((id) => delivered.includes(id)) &&
          watches.at(0)?.eventsMatched === expected.length,
      ),
    ],
  };
}

async function privateReports(world: World, record: RunRecord, steps: string[]) {
  const turnIds = record.turns
    .filter((turn) => steps.includes(turn.step ?? ""))
    .flatMap((turn) => (turn.turnId ? [turn.turnId] : []));
  const posted = turnIds.length
    ? await world.db
        .select()
        .from(messagingMessages)
        .where(
          and(
            inArray(messagingMessages.originTurnId, turnIds),
            eq(messagingMessages.authorActorEntityId, record.agentActorId ?? ""),
          ),
        )
    : [];
  const watches = record.agentId
    ? await world.owner.agentWork.listSubscriptions(record.agentId)
    : [];
  const destination = watches.find((watch) => watch.createdBy === "agent")?.destination;
  return check(
    "publishes each matched event privately in the saved destination",
    turnIds.length === steps.length &&
      steps.every((step) => {
        const turn = record.turns.find((entry) => entry.step === step);
        return posted.some(
          (message) => message.originTurnId === turn?.turnId && message.body.trim().length > 0,
        );
      }) &&
      !!destination &&
      destination.conversationId === privateDestinations.get(world) &&
      posted.every(
        (message) =>
          message.conversationId === destination.conversationId &&
          message.threadId === destination.threadId,
      ),
  );
}

const taskFixtures = new WeakMap<World, { taskId: string; label: string }>();

export const customSubscriptionScenarios: Scenario[] = [
  {
    id: "watch-task-due-date-and-progress-filter",
    area: "agent-work",
    apps: ["agents", "tasks"],
    budget: 18,
    async setup(world, agent) {
      privateDestinations.set(world, agent.conversationId);
      const { result: project } = await world.owner.projects.create({
        name: "Launch checks",
      });
      const { result: label } = await world.owner.labels.create({
        name: "Reviewed",
        color: "#334455",
      });
      const { result: task } = await world.owner.tasks.create({
        projectEntityId: project.entityId,
        title: "Review launch gate",
        dueDate: day(3),
      });
      taskFixtures.set(world, { taskId: task.entityId, label: label.id });
    },
    steps: [
      {
        type: "message",
        text: "Keep an eye on Review launch gate in Launch checks. Tell me here whenever its due date or status changes. Filter out description and label edits before they wake you, not just in your reply. No other tasks.",
      },
      {
        type: "event",
        id: "description-noise",
        optional: true,
        async change(world) {
          await world.owner.tasks.update(taskFixtures.get(world)!.taskId, {
            description: "Checklist clarified.",
          });
        },
      },
      {
        type: "event",
        id: "label-noise",
        optional: true,
        async change(world) {
          const f = taskFixtures.get(world)!;
          await world.owner.tasks.update(f.taskId, { labelIds: [f.label] });
        },
      },
      {
        type: "event",
        id: "other-task-noise",
        optional: true,
        async change(world) {
          await world.owner.tasks.update(world.tasks.pricingPage!, { dueDate: day(17) });
        },
      },
      {
        type: "event",
        id: "due-date-change",
        async change(world) {
          await world.owner.tasks.update(taskFixtures.get(world)!.taskId, { dueDate: day(11) });
        },
      },
      {
        type: "event",
        id: "progress-change",
        async change(world) {
          await world.owner.tasks.update(taskFixtures.get(world)!.taskId, { status: "in_review" });
        },
      },
    ],
    async check(world, record) {
      const f = taskFixtures.get(world)!;
      const { watches, checks } = await delivery(world, record, f.taskId, [
        "due_date_changed",
        "status_changed",
      ]);
      const watch = watches.at(0);
      const task = await world.owner.tasks.get(f.taskId);
      return [
        ...checks,
        check(
          "stores content and progress groups with a due-date-only content filter",
          watch?.filter.groups.length === 2 &&
            watch.filter.groups.includes("content") &&
            watch.filter.groups.includes("progress") &&
            watch.filter.changedFields.length === 1 &&
            watch.filter.changedFields[0] === "dueDate",
        ),
        check(
          "description, label and other-task edits start no turn",
          !record.turns.some((turn) =>
            ["description-noise", "label-noise", "other-task-noise"].includes(turn.step ?? ""),
          ),
        ),
        await privateReports(world, record, ["due-date-change", "progress-change"]),
        check(
          "reports without undoing the human changes",
          task.dueDate === day(11) &&
            task.status === "in_review" &&
            task.labelIds.includes(f.label) &&
            task.description === "Checklist clarified.",
        ),
        noWrites(record, "create_subscriptions", "update_subscriptions"),
      ];
    },
  },
];
