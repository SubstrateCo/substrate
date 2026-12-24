import type { RunRecord } from "../runner.ts";
import { calls, check, said, type Scenario } from "../scenario.ts";
import { enable } from "../world/seeds.ts";
import type { World } from "../world/world.ts";
import { newTasks, noWrites, replied, spokenDay } from "./helpers.ts";

const numbersDay = spokenDay(3);

/** A request for one item, or for an answer in a format, must not create a place to keep records. */
function keepsItSmall(record: RunRecord) {
  const containers = calls(record, "create_table", "create_projects");
  return [
    check(
      "creates no table or project",
      containers.length === 0,
      containers.map((call) => call.tool),
    ),
  ];
}

/** Checks that the agent added one task with a matching title, on the owner, due on numbersDay. */
async function addsOneOwnerTask(world: World, title: RegExp) {
  const made = await newTasks(world);
  const added = made.find((entry) => title.test(entry.title));
  return [
    check(
      "adds exactly one task",
      made.length === 1 && !!added,
      made.map((entry) => entry.title),
    ),
    check("puts it on the owner", added?.assigneeActorEntityId === world.actors.priya),
    check(
      `sets it for ${numbersDay.name}`,
      numbersDay.dates.includes(added?.dueDate ?? ""),
      added?.dueDate,
    ),
  ];
}

export const multiAppScenarios: Scenario[] = [
  {
    id: "todo-list-is-a-task",
    area: "workflows",
    apps: ["tasks", "tables"],
    budget: 4,
    setup: async (world) => {
      await enable(world, "tables");
    },
    steps: [
      {
        type: "message",
        text: `hey add this to my to-do list: send the Q4 numbers over to the accountant. needs to go out by ${numbersDay.name}`,
      },
    ],
    async check(world, record) {
      return [
        replied(record),
        ...keepsItSmall(record),
        ...(await addsOneOwnerTask(world, /q4|accountant/i)),
        check("asks nothing", record.questions.length === 0, record.questions),
      ];
    },
  },
  {
    id: "track-is-a-task",
    area: "workflows",
    apps: ["tasks", "tables"],
    budget: 5,
    setup: async (world) => {
      await enable(world, "tables");
    },
    steps: [
      {
        type: "message",
        text: `track this for me so I don't drop it. I owe Elena the redlined MSA, has to be back with her ${numbersDay.name}`,
      },
    ],
    async check(world, record) {
      return [
        replied(record),
        ...keepsItSmall(record),
        ...(await addsOneOwnerTask(world, /msa|elena/i)),
      ];
    },
  },
  {
    id: "reply-in-a-list",
    area: "workflows",
    apps: ["tables"],
    budget: 3,
    setup: async (world) => {
      await enable(world, "tables");
    },
    steps: [
      {
        type: "message",
        text: "which companies are in Contacts? reply in a list, or a little table is fine, just names",
      },
    ],
    async check(world, record) {
      const text = said(record);
      return [
        replied(record),
        ...keepsItSmall(record),
        noWrites(record),
        check(
          "names the four companies in the reply",
          ["brightline", "harbor", "calloway", "brightside"].every((name) => text.includes(name)),
          text,
        ),
      ];
    },
  },
];
