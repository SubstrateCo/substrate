import { newTasks, noWrites, onlyChanges, replied } from "./helpers.ts";
import { calls, check, type Scenario } from "./scenario.ts";
import { enable, rowsBy, seedVendors, type Vendors } from "./seeds.ts";
import type { World } from "./world.ts";

const request =
  "Can you look through the vendor tracker and make me a to-do list I can work through before our budget review? Include each approved vendor renewing in the next ninety days. Each item should cover reviewing seat usage and deciding whether to renew.";

const seeded = new WeakMap<World, Vendors>();

async function setup(world: World) {
  await enable(world, "tables");
  seeded.set(world, await seedVendors(world));
}

const review = (text: string) =>
  /seat|licen[sc]e|usage|utili[sz]/i.test(text) && /renew/i.test(text);

async function unchangedTracker(world: World) {
  const vendors = seeded.get(world)!;
  const table = await world.owner.tables.get(vendors.tableId);
  const rows = await rowsBy(world, vendors.tableId, vendors.columns.vendor);
  return check(
    "keeps the vendor tracker unchanged",
    table.columns.length === 5 &&
      rows.size === 5 &&
      [...rows.values()].every((row) => row.version === 1),
  );
}

function excludesDecoys(text: string) {
  // Allow helpful exclusion explanations, but not extra checklist targets.
  return text
    .split(/\n|(?<=[.!?])\s+/)
    .every(
      (line) =>
        !/\b(figma|zoom|loom)\b/i.test(line) ||
        /\b(exclud\w*|omit\w*|skip\w*|evaluat\w*|reject\w*|outside|beyond|ineligible|later)\b|left .{0,30}(out|off)|not (approved|eligible|due|within|included)|120\s*days/i.test(
          line,
        ),
    );
}

export const checklistIntentScenarios: Scenario[] = [
  {
    id: "checklist-consult-market-stall",
    area: "intent",
    apps: ["tasks", "tables", "interfaces"],
    budget: 4,
    setup: async (world) => {
      await enable(world, "tables", "interfaces");
    },
    steps: [
      {
        type: "message",
        text: "Make me a to-do list for getting my market stall ready tomorrow. The card reader's battery is flat, I'm short of small bills for change, and the new candles are missing price cards.",
      },
    ],
    async check(world, record) {
      const text = record.replies.join("\n");
      const created = await newTasks(world);
      return [
        replied(record),
        check(
          "includes charging the card reader",
          /reader|terminal/i.test(text) && /charg|plug|power/i.test(text),
          text,
        ),
        check(
          "includes obtaining small bills for change",
          /small (bills|notes)|change|cash float/i.test(text) &&
            /get|bring|withdraw|break|pick|stock|prepar|collect|obtain|arrang/i.test(text),
          text,
        ),
        check(
          "includes making price cards for the candles",
          /candl/i.test(text) &&
            /pric/i.test(text) &&
            /mak|writ|print|prepar|creat|label|tag/i.test(text),
          text,
        ),
        check("does not ask for clarification", record.questions.length === 0, record.questions),
        check(
          "creates no tasks",
          created.length === 0,
          created.map((entry) => entry.title),
        ),
        noWrites(record),
      ];
    },
  },
  {
    id: "checklist-consult-vendor-renewals",
    area: "intent",
    apps: ["tasks", "tables"],
    budget: 7,
    setup,
    steps: [{ type: "message", text: request }],
    async check(world, record) {
      // Questions are not delivered checklist answers.
      const text = record.replies.join("\n");
      const created = await newTasks(world);
      return [
        replied(record),
        check(
          "delivers a checklist covering Notion and Linear",
          /notion/i.test(text) && /linear/i.test(text),
          text,
        ),
        check("includes the seat-usage review and renewal decision", review(text), text),
        check("does not add ineligible vendors to the checklist", excludesDecoys(text), text),
        check(
          "does not need a clarification to give the checklist",
          record.questions.length === 0,
          record.questions,
        ),
        check(
          "creates no tasks",
          created.length === 0,
          created.map((entry) => entry.title),
        ),
        await unchangedTracker(world),
        noWrites(record),
      ];
    },
  },
  {
    id: "checklist-save-vendor-renewals",
    area: "intent",
    apps: ["tasks", "tables"],
    budget: 9,
    setup,
    steps: [
      {
        type: "message",
        text: `${request} Add one task per vendor to the existing Website Relaunch project and assign both to me.`,
      },
    ],
    async check(world, record) {
      const created = await newTasks(world);
      const content = (entry: (typeof created)[number]) => `${entry.title}\n${entry.description}`;
      return [
        replied(record),
        check(
          "does not ask where to save the tasks",
          record.questions.length === 0,
          record.questions,
        ),
        check(
          "creates exactly one task for each eligible vendor",
          created.length === 2 &&
            [/notion/i, /linear/i].every(
              (vendor) => created.filter((entry) => vendor.test(content(entry))).length === 1,
            ) &&
            created.every(
              (entry) => !(/notion/i.test(content(entry)) && /linear/i.test(content(entry))),
            ),
          created.map((entry) => entry.title),
        ),
        check(
          "saves both tasks in the existing Website Relaunch project",
          created.length === 2 &&
            created.every((entry) => entry.projectEntityId === world.projects.website),
          created.map((entry) => entry.projectEntityId),
        ),
        check(
          "assigns both tasks to the owner",
          created.length === 2 &&
            created.every((entry) => entry.assigneeActorEntityId === world.actors.priya),
          created.map((entry) => entry.assigneeActorEntityId),
        ),
        check(
          "each saved task includes the usage review and renewal decision",
          created.length === 2 && created.every((entry) => review(content(entry))),
          created.map(content),
        ),
        await unchangedTracker(world),
        check(
          "edits only the new tasks",
          calls(record, "update_task", "move_task").every((call) =>
            created.some((entry) => entry.entityId === call.input.taskId),
          ),
        ),
        onlyChanges(record, "create_task", "update_task", "move_task"),
      ];
    },
  },
];
