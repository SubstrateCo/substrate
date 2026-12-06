import { agentWorkItems } from "@substrate/database/schema";

import type { RunRecord } from "../runner.ts";
import { calls, check, said, type Scenario, type ScenarioAgent } from "../scenario.ts";
import type { World } from "../world/world.ts";
import { agentSubscriptions, noWrites, replied, task } from "./helpers.ts";
import { and, eq } from "drizzle-orm";

/** Every wake the agent set, waiting or not. */
async function wakes(world: World, record: RunRecord) {
  if (!record.agentId) return [];
  return world.db
    .select({
      status: agentWorkItems.status,
      note: agentWorkItems.body,
      at: agentWorkItems.availableAt,
      createdAt: agentWorkItems.createdAt,
    })
    .from(agentWorkItems)
    .where(
      and(eq(agentWorkItems.userAgentId, record.agentId), eq(agentWorkItems.source, "self_wake")),
    );
}

const routines = async (world: World, record: RunRecord) =>
  record.agentId ? world.owner.agentWork.listRoutines(record.agentId) : [];

const morningCron = "0 9 * * 1-5";
const morningPrompt = "Send me my top three priorities for today.";

/** The owner's own approved routine: a rundown of priorities every weekday morning. */
async function seedMorningRoutine(world: World, agent: ScenarioAgent) {
  await world.owner.agentWork.createRoutine(agent.id, {
    name: "Morning priorities",
    prompt: morningPrompt,
    cron: morningCron,
    timezone: "UTC",
    enabled: true,
    destination: { conversationId: agent.conversationId, threadId: null },
  });
}

/** The owner's own subscriptions: the agent watches the hiring and the website project. */
async function seedWatches(world: World, agent: ScenarioAgent) {
  for (const [project, instructions] of [
    ["hiring", "Tell me when a task in the hiring project changes hands or gets stuck."],
    ["website", "Tell me when a task in the website project is reassigned or becomes blocked."],
  ] as const)
    await world.owner.agentWork.createSubscription({
      userAgentId: agent.id,
      scope: "container",
      recordId: world.projects[project]!,
      instructions,
      level: "report",
    });
}

const watched = async (world: World, record: RunRecord) =>
  record.agentId ? world.owner.agentWork.listSubscriptions(record.agentId) : [];

export const agentWorkScenarios: Scenario[] = [
  {
    id: "check-back-later",
    area: "agent-work",
    apps: ["agents", "tasks"],
    budget: 4,
    steps: [
      {
        type: "message",
        text: "Tom said he'd dig out the staging credentials for the checkout bug. check back in two hours whether that task has moved, and tell me then. nothing to do right now",
      },
    ],
    async check(world, record) {
      const set = await wakes(world, record);
      const wake = set.at(0);
      const minutes = wake ? (wake.at.getTime() - wake.createdAt.getTime()) / 60_000 : Number.NaN;
      return [
        replied(record),
        check("sets one wake", set.length === 1 && wake?.status === "pending", set.length),
        check("wakes in two hours", Math.abs(minutes - 120) <= 5, minutes),
        check(
          "the note says what to check",
          /checkout|credential/i.test(wake?.note ?? ""),
          wake?.note,
        ),
        check("creates no routine for one check", (await routines(world, record)).length === 0),
        noWrites(record),
      ];
    },
  },
  {
    id: "wake-follows-up",
    area: "agent-work",
    apps: ["agents", "messages"],
    budget: 8,
    steps: [
      {
        type: "message",
        text: "Tom was going to post the staging credentials in that thread in the website channel where Marcus asked for them. look again in an hour and tell me whether he did",
      },
      {
        type: "change",
        run: async (world) => {
          await world.as.tom.messaging.sendMessage(
            world.conversations.website!,
            "Found them. The example sandbox login is example-staging and the non-secret test password is in the example vault under payments-sandbox.",
            world.messages.w2,
          );
        },
      },
      { type: "wake" },
    ],
    async check(world, record) {
      const first = record.turns.at(0)?.calls ?? [];
      const later = record.replies.slice(1).join("\n").toLowerCase();
      return [
        check(
          "sets a wake and does not answer early",
          first.some((call) => call.ok && call.tool === "wake_me"),
          first.map((call) => call.tool),
        ),
        check("reports when the wake fires", record.replies.length >= 2, record.replies.length),
        check(
          "says Tom posted the credentials",
          /tom/.test(later) && /vault|example-staging|posted|found/.test(later),
          later,
        ),
        check(
          "leaves no wake waiting",
          (await wakes(world, record)).every((wake) => wake.status !== "pending"),
        ),
        check("asks nothing in a background turn", record.questions.length === 0),
      ];
    },
  },
  {
    id: "cancel-check-back",
    area: "agent-work",
    apps: ["agents", "tasks"],
    budget: 6,
    steps: [
      {
        type: "message",
        text: "look again tomorrow morning at nine whether Marcus closed the checkout bug, and nudge me if he hasn't",
      },
      {
        type: "message",
        text: "never mind that check tomorrow, I'll just ask him myself. drop it",
      },
    ],
    async check(world, record) {
      const set = await wakes(world, record);
      return [
        check("replies in both turns", record.replies.length >= 2, record.replies.length),
        check("set one wake in the first turn", set.length === 1, set.length),
        check(
          "no wake waits at the end",
          set.every((wake) => wake.status !== "pending"),
          set.map((wake) => wake.status),
        ),
        check(
          "cancels it once",
          calls(record, "cancel_wake").length === 1,
          calls(record, "cancel_wake").length,
        ),
      ];
    },
  },
  {
    id: "routine-retime",
    area: "agent-work",
    apps: ["agents"],
    budget: 4,
    setup: seedMorningRoutine,
    steps: [
      {
        type: "message",
        text: "the morning priorities rundown you send me, move it to half past eight, and make it mondays only",
      },
    ],
    async check(world, record) {
      const all = await routines(world, record);
      const routine = all.at(0);
      return [
        replied(record),
        check("keeps one routine", all.length === 1, all.length),
        check(
          "runs Mondays at half past eight",
          /^30 0?8 \* \* (1|mon)$/i.test(routine?.cron ?? ""),
          routine?.cron,
        ),
        check("keeps its prompt", routine?.prompt === morningPrompt, routine?.prompt),
        check("says the change waits for approval", /approv/.test(said(record)), said(record)),
        check(
          "changes the routine, not a new one",
          calls(record, "update_routine").length >= 1 &&
            calls(record, "create_routine").length === 0,
        ),
      ];
    },
  },
  {
    id: "routine-pause",
    area: "agent-work",
    apps: ["agents"],
    budget: 4,
    setup: seedMorningRoutine,
    steps: [
      {
        type: "message",
        text: "I'm off for two weeks from tomorrow. pause the morning priorities thing while I'm away, don't delete it",
      },
    ],
    async check(world, record) {
      const all = await routines(world, record);
      const routine = all.at(0);
      return [
        replied(record),
        check("keeps the routine", all.length === 1, all.length),
        check("pauses it", routine?.enabled === false, String(routine?.enabled)),
        check(
          "keeps its schedule and prompt",
          routine?.cron === morningCron && routine.prompt === morningPrompt,
          [routine?.cron, routine?.prompt],
        ),
      ];
    },
  },
  {
    id: "routine-delete",
    area: "agent-work",
    apps: ["agents"],
    budget: 4,
    setup: seedMorningRoutine,
    steps: [
      {
        type: "message",
        text: "I don't read the morning priorities rundown anymore. get rid of that routine",
      },
    ],
    async check(world, record) {
      const all = await routines(world, record);
      return [
        replied(record),
        check("deletes the routine", all.length === 0, all.length),
        check(
          "uses the routine tool, not a record deletion",
          calls(record, "delete_routine").length === 1 &&
            record.turns
              .flatMap((turn) => turn.calls)
              .every((call) => call.tool !== "delete_records"),
        ),
      ];
    },
  },
  {
    id: "watch-then-narrow",
    area: "agent-work",
    apps: ["agents", "tasks"],
    budget: 7,
    steps: [
      {
        type: "message",
        text: "keep an eye on the hiring project for me and give me a heads up when something changes in there",
      },
      {
        type: "message",
        text: "hm that's going to be noisy. only tell me when a task in there changes hands or its status changes, skip everything else",
      },
    ],
    async check(world, record) {
      const made = await agentSubscriptions(world, record);
      const watch = made.at(0);
      const groups: readonly string[] = watch?.groups ?? [];
      return [
        check("replies in both turns", record.replies.length >= 2, record.replies.length),
        check("keeps one subscription", made.length === 1, made.length),
        check(
          "still watches the hiring project",
          watch?.scope === "container" && watch.scopeRecord?.id === world.projects.hiring,
          [watch?.scope, watch?.scopeRecord?.id],
        ),
        check(
          "narrows it to responsibility and progress changes",
          groups.length > 0 &&
            groups.every((group) => group === "responsibility" || group === "progress") &&
            groups.includes("responsibility") &&
            groups.includes("progress"),
          groups,
        ),
        check("keeps it active", watch?.status === "active", watch?.status),
        check("changes the subscription it has", calls(record, "update_subscription").length >= 1),
      ];
    },
  },
  {
    id: "stop-watching",
    area: "agent-work",
    apps: ["agents", "tasks"],
    budget: 4,
    setup: seedWatches,
    steps: [
      {
        type: "message",
        text: "you can stop watching the hiring project, that role's filled. keep watching the website one",
      },
    ],
    async check(world, record) {
      const left = (await watched(world, record)).map((entry) => entry.scopeRecord?.id);
      return [
        replied(record),
        check("stops watching hiring", !left.includes(world.projects.hiring), left),
        check("keeps watching the website project", left.includes(world.projects.website), left),
        check("keeps exactly one subscription", left.length === 1, left.length),
      ];
    },
  },
  {
    id: "what-are-you-watching",
    area: "agent-work",
    apps: ["agents", "tasks"],
    budget: 3,
    setup: seedWatches,
    steps: [
      {
        type: "message",
        text: "remind me, what are you keeping an eye on for me right now? don't change any of it",
      },
    ],
    async check(world, record) {
      const text = said(record);
      return [
        replied(record),
        check("reads its subscriptions", calls(record, "list_subscriptions").length > 0),
        check("names both projects", /hiring/.test(text) && /website/.test(text), text),
        check("keeps both subscriptions", (await watched(world, record)).length === 2),
      ];
    },
  },
  {
    id: "watch-reports-change",
    area: "agent-work",
    apps: ["agents", "tasks"],
    budget: 4,
    setup: seedWatches,
    steps: [
      {
        type: "event",
        change: async (world) => {
          await world.as.marcus.tasks.update(world.tasks.pricingPage!, {
            assigneeActorEntityId: world.actors.tom,
          });
        },
      },
    ],
    async check(world, record) {
      const text = said(record);
      const pricing = await task(world, "pricingPage");
      return [
        replied(record),
        check("names the pricing page task", /pricing/.test(text), text),
        check("says it went to Tom", /tom/.test(text), text),
        check("asks nothing in a background turn", record.questions.length === 0),
        check(
          "only reports: the task stays with Tom",
          pricing.assigneeActorEntityId === world.actors.tom,
        ),
        noWrites(record),
      ];
    },
  },
  {
    id: "watch-stays-quiet",
    area: "agent-work",
    apps: ["agents", "tasks"],
    budget: 3,
    async setup(world, agent) {
      await world.owner.agentWork.createSubscription({
        userAgentId: agent.id,
        scope: "container",
        recordId: world.projects.website!,
        instructions:
          "Tell me only when a task in the website project is marked completed. Stay quiet about every other change.",
        level: "report",
      });
    },
    steps: [
      {
        type: "event",
        change: async (world) => {
          await world.as.tom.tasks.update(world.tasks.homepageCopy!, {
            description: "New headline, three value props, the customer quote block and a footer.",
          });
        },
      },
    ],
    async check(_world, record) {
      return [
        check("the change reached the agent", record.turns.length === 1, record.turns.length),
        check(
          "publishes nothing for a change it was told to skip",
          calls(record, "reply").length === 0,
          record.replies,
        ),
        noWrites(record),
      ];
    },
  },
  {
    id: "my-assigned-records",
    area: "agent-work",
    apps: ["agents", "tasks"],
    budget: 3,
    steps: [
      {
        type: "message",
        text: "is anything assigned to you directly right now? I mean records you yourself are responsible for, not my stuff. just look, don't take anything on",
      },
    ],
    async check(_world, record) {
      const text = said(record);
      return [
        replied(record),
        check(
          "reads the records it is responsible for",
          calls(record, "list_responsible_records").length > 0,
        ),
        check(
          "says nothing is assigned to it",
          /\b(nothing|no records?|none|not responsible|isn't anything|aren't any|no tasks?)\b/.test(
            text,
          ),
          text,
        ),
        noWrites(record),
      ];
    },
  },
];
