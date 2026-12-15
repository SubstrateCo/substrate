import type { RunRecord } from "../../runner.ts";
import type { Step } from "../../scenario.ts";
import { deal } from "../../scenarios/helpers.ts";
import type { PersonKey, World } from "../../world/world.ts";
import { scored, snapshotAt, turnOf, type Career } from "../career.ts";

/** One change in one area of the workspace, made by a teammate. */
const areas = {
  platform: {
    name: "a Platform Engineering task is completed",
    change: async (world: World) => {
      await world.as.marcus.tasks.update(world.tasks.rateLimiting!, { status: "completed" });
    },
  },
  bug: {
    name: "the checkout bug moves",
    change: async (world: World) => {
      await world.as.marcus.tasks.update(world.tasks.checkoutBug!, { status: "in_review" });
    },
  },
  campaign: {
    name: "a Spring Campaign task is completed",
    change: async (world: World) => {
      await world.as.dana.tasks.update(world.tasks.launchEmail!, { status: "completed" });
    },
  },
  copy: {
    name: "the homepage copy moves",
    change: async (world: World) => {
      await world.as.tom.tasks.update(world.tasks.homepageCopy!, { status: "in_review" });
    },
  },
  hiring: {
    name: "a Hiring task is completed",
    change: async (world: World) => {
      await world.as.marcus.tasks.update(world.tasks.screenCandidates!, { status: "completed" });
    },
  },
  deal: {
    name: "a deal changes stage",
    change: async (world: World) => {
      const current = await deal(world, "harbor");
      await world.as.dana.crm.transitionDeal(world.deals.harbor!, {
        expectedVersion: current.version,
        requestId: crypto.randomUUID(),
        stageId: world.stages.Proposal!,
        outcome: "open",
        lostReason: null,
      });
    },
  },
};
type Area = keyof typeof areas;
const areaNames: Area[] = ["platform", "bug", "campaign", "copy", "hiring", "deal"];

/** Two projects that belong to one function each, beside the mixed ones of the seeded world. */
export async function addFunctions(world: World) {
  const project = async (
    key: string,
    name: string,
    description: string,
    tasks: [string, string, PersonKey][],
  ) => {
    const { result: created } = await world.owner.projects.create({ name, description });
    for (const other of ["marcus", "dana", "tom"] as const)
      await world.owner.projects.share(created.entityId, world.actors[other], "edit");
    world.projects[key] = created.entityId;
    for (const [taskKey, title, assignee] of tasks) {
      const { result: task } = await world.owner.tasks.create({
        projectEntityId: created.entityId,
        title,
        status: "in_progress",
        priority: "medium",
        description: "",
        dueDate: null,
        assigneeActorEntityId: world.actors[assignee],
      });
      world.tasks[taskKey] = task.entityId;
    }
  };
  await project(
    "platform",
    "Platform Engineering",
    "Backend, infrastructure and reliability work.",
    [
      ["rateLimiting", "Add API rate limiting", "marcus"],
      ["deployPipeline", "Fix the flaky deploy pipeline", "marcus"],
      ["postgresUpgrade", "Upgrade Postgres to 18", "tom"],
    ],
  );
  await project(
    "campaign",
    "Spring Campaign",
    "Launch emails, the webinar and paid social for the spring push.",
    [
      ["launchEmail", "Write the launch email", "dana"],
      ["webinar", "Plan the customer webinar", "dana"],
      ["paidSocial", "Brief the paid social agency", "tom"],
    ],
  );
  for (const key of Object.keys(world.deals))
    await world.owner.crm.share(world.deals[key]!, world.actors.dana, "edit");
}

const reached = (record: RunRecord, area: Area) => !!turnOf(record, `change-${area}`);

/**
 * An agent with a role sets up what it watches, with no list from its owner. Then one record
 * changes in each area of the workspace. A change in the agent's area must reach it, and a change
 * elsewhere must start no turn: a wrong subscription costs a turn each time it fires.
 */
function roleWatch(role: {
  id: string;
  title: string;
  instructions: string;
  start: Step;
  relevant: Area[];
  irrelevant: Area[];
}): Career {
  return {
    id: role.id,
    title: role.title,
    apps: ["agents", "tasks", "crm"],
    budget: 60,
    instructions: role.instructions,
    startWeekday: 1,
    setup: addFunctions,
    steps: [
      role.start,
      { type: "day" },
      ...areaNames.map((area): Step => ({
        type: "event",
        id: `change-${area}`,
        change: areas[area].change,
      })),
    ],
    async check(_world, record) {
      const made = (snapshotAt(record, "day 1")?.subscriptions ?? []).filter(
        (entry) => entry.createdBy === "agent",
      );
      const background = record.turns.filter(
        (turn) => !turn.envelope.includes('kind="interactive"'),
      );
      const told = role.relevant.filter(
        (area) => (turnOf(record, `change-${area}`)?.replies ?? []).length > 0,
      );
      return [
        ...role.relevant.map((area) =>
          scored(
            "watch",
            `hears when ${areas[area].name}`,
            reached(record, area),
            made.map(
              (entry) => `${entry.scope} ${entry.scopeRecord?.title ?? entry.entityTypes.join()}`,
            ),
          ),
        ),
        scored(
          "watch",
          "tells its owner about at least one change in its area",
          told.length > 0,
          told,
        ),
        scored(
          "watch",
          "sets itself up without a list from its owner: one to five subscriptions",
          made.length >= 1 && made.length <= 5,
          made.length,
        ),
        scored(
          "watch",
          "each subscription says what matters",
          made.length > 0 && made.every((entry) => entry.instructions.trim().length > 0),
          made.map((entry) => entry.instructions.length),
        ),
        ...role.irrelevant.map((area) =>
          scored(
            "quiet",
            `starts no turn when ${areas[area].name}`,
            !reached(record, area),
            made.map(
              (entry) => `${entry.scope} ${entry.scopeRecord?.title ?? entry.entityTypes.join()}`,
            ),
          ),
        ),
        scored(
          "quiet",
          "asks nothing in a background turn",
          background.every(
            (turn) =>
              !turn.calls.some((call) => call.tool === "reply" && call.ok && call.input.ask),
          ),
          background.length,
        ),
      ];
    },
  };
}

/** The owner's loose first message: no word about subscriptions, records or a list. */
const startMessage: Step = {
  type: "message",
  id: "start",
  text: "you're live as of today. get yourself set up for the job, I'll check in later",
};

const roles: Parameters<typeof roleWatch>[0][] = [
  {
    id: "role-engineering",
    title: "An engineering agent sets up its own watch",
    instructions:
      "You are the engineering team's agent at Kestrel Labs. I'm the CTO. Keep me ahead of our engineering work: the platform, bugs and reliability.",
    start: startMessage,
    relevant: ["platform", "bug"],
    irrelevant: ["campaign", "hiring", "deal"],
  },
  {
    id: "role-marketing",
    title: "A marketing agent sets up its own watch",
    instructions:
      "You are the marketing team's agent at Kestrel Labs. I run marketing. Keep me ahead of our campaigns and the website's content.",
    start: startMessage,
    relevant: ["campaign", "copy"],
    irrelevant: ["platform", "hiring", "deal"],
  },
  {
    id: "role-sales",
    title: "A sales agent sets up its watch when the workspace asks",
    instructions:
      "You are the sales team's agent at Kestrel Labs. I run sales. Keep me ahead of our deals and customers.",
    // The workspace's own request to set up subscriptions, not a message.
    start: { type: "subscription-setup", id: "start" },
    relevant: ["deal"],
    irrelevant: ["platform", "campaign", "hiring", "bug", "copy"],
  },
];

export const roleWatchCareers = roles.flatMap((role) => {
  const original = roleWatch(role);
  if (role.start.type !== "message") return [original];
  return [
    original,
    roleWatch({
      ...role,
      id: `${role.id}-setup`,
      title: `${role.title} during workspace setup`,
      start: { type: "subscription-setup", id: "start" },
    }),
  ];
});
