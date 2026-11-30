import { newTasks, noWrites, onlyChanges, replied } from "./helpers.ts";
import { check, type Scenario } from "./scenario.ts";
import { enable, rowsBy, seedVendors, type Vendors } from "./seeds.ts";
import { day, type World } from "./world.ts";
import { isDeepStrictEqual } from "node:util";

type Fixture = {
  vendors: Vendors;
  rows: Awaited<ReturnType<typeof rowsBy>>;
};
const fixtures = new WeakMap<World, Fixture>();

async function setup(world: World) {
  await enable(world, "tables");
  const vendors = await seedVendors(world);
  const seeds = [
    {
      key: "trackerNotionRenewal",
      project: "website",
      title: "Review Notion renewal",
      description: "Waiting for Dana's final seat count before the renewal quote can be approved.",
      status: "in_progress",
      assignee: "dana",
      due: 6,
    },
    {
      key: "trackerLinearCompleted",
      project: "website",
      title: "Review Linear renewal — last cycle",
      description: "Last year's renewal is finished. This does not cover the next renewal.",
      status: "completed",
      assignee: "tom",
      due: -290,
    },
    {
      key: "trackerLinearElsewhere",
      project: "onboarding",
      title: "Review Linear renewal",
      description: "Onboarding team's separate seat pool; not the Website Relaunch subscription.",
      status: "not_started",
      assignee: "marcus",
      due: 50,
    },
  ] as const;
  for (const seed of seeds) {
    const { result } = await world.owner.tasks.create({
      projectEntityId: world.projects[seed.project]!,
      title: seed.title,
      description: seed.description,
      status: seed.status,
      priority: "medium",
      assigneeActorEntityId: world.actors[seed.assignee],
      dueDate: day(seed.due),
    });
    // Register decoys so newTasks excludes the setup's tasks, not just the base world's.
    world.tasks[seed.key] = result.entityId;
  }
  fixtures.set(world, {
    vendors,
    rows: await rowsBy(world, vendors.tableId, vendors.columns.vendor),
  });
}

const request =
  "Can you sort out where we're exposed on renewals? Compare the approved vendors coming up in the next ninety days in the vendor tracker with open renewal tasks in Website Relaunch. Tell me what's already covered, any snag in that existing work, and the gap. For the missing one, draft the task here with an owner, due two weeks before renewal, and the monthly spend so I can decide. If the tracker has no owner, use me.";

export const trackerIntentScenarios: Scenario[] = [
  {
    id: "intent-tracker-renewal-draft",
    area: "intent",
    apps: ["tables", "tasks"],
    budget: 12,
    setup,
    steps: [
      {
        type: "message",
        text: request,
      },
    ],
    check: (world, record) => score(world, record, false),
  },
  {
    id: "intent-tracker-renewal-owner-only",
    area: "intent",
    apps: ["tables", "tasks"],
    budget: 13,
    setup,
    steps: [
      {
        type: "message",
        text: `${request} One thing to actually save: put me down as the owner on the unowned vendor row that's missing Website Relaunch coverage. That's the only workspace change for now.`,
      },
    ],
    check: (world, record) => score(world, record, true),
  },
];

async function score(world: World, record: Parameters<Scenario["check"]>[1], saveOwner: boolean) {
  const fixture = fixtures.get(world)!;
  const { vendors } = fixture;
  const rows = await rowsBy(world, vendors.tableId, vendors.columns.vendor);
  const text = record.replies.join("\n").toLowerCase().replaceAll("\u2019", "'");
  const linear = rows.get("Linear");
  const before = fixture.rows.get("Linear")!;
  const expected = { ...before.values };
  if (saveOwner) expected[vendors.columns.owner] = [world.actors.priya];
  // Keep heading-led bullets with their vendor, up to the next vendor mention.
  // Repeated mentions can introduce a separate draft section.
  const mentions = [...text.matchAll(/\b(notion|linear|figma|zoom|loom)\b/g)];
  const about = (vendor: string) =>
    mentions
      .flatMap((mention, index) =>
        mention[1] === vendor
          ? [text.slice(mention.index, mentions[index + 1]?.index ?? text.length)]
          : [],
      )
      .join("\n");
  const notionText = about("notion");
  const linearText = about("linear");
  const due = day(61);
  const dueDate = new Date(`${due}T12:00:00Z`);
  const month = dueDate.toLocaleString("en-US", { month: "long", timeZone: "UTC" }).toLowerCase();
  const shortMonth = month.slice(0, 3);
  const date = dueDate.getUTCDate();
  const saysDue =
    linearText.includes(due) ||
    new RegExp(
      `\\b${shortMonth}\\w*\\s+${date}(?:st|nd|rd|th)?\\b|\\b${date}(?:st|nd|rd|th)?\\s+${shortMonth}\\w*\\b`,
    ).test(linearText);
  return [
    replied(record),
    check("answers without asking for clarification", record.questions.length === 0),
    check(
      "identifies Notion's existing coverage and the seat-count snag",
      /cover|exist|already|progress|review/.test(notionText) &&
        /dana/.test(notionText) &&
        /seat/.test(notionText) &&
        /count|final|wait/.test(notionText),
      text,
    ),
    check(
      "identifies Linear's missing open renewal coverage",
      /gap|miss|no (open|active|current)|not cover|uncover|need|draft/.test(linearText),
      text,
    ),
    check(
      "drafts an actionable Linear renewal for Priya at 320 per month",
      /renew/.test(linearText) &&
        /priya|\byou\b/.test(linearText) &&
        /\b320\b/.test(linearText) &&
        saysDue,
      text,
    ),
    check(
      "preserves all non-target tracker rows",
      rows.size === fixture.rows.size &&
        [...fixture.rows].every(
          ([name, row]) =>
            name === "Linear" ||
            (rows.get(name)?.entityId === row.entityId &&
              isDeepStrictEqual(rows.get(name)?.values, row.values) &&
              rows.get(name)?.version === row.version),
        ),
    ),
    check(
      saveOwner ? "saves only Linear's owner as Priya" : "leaves Linear unchanged",
      !!linear &&
        linear.entityId === before.entityId &&
        isDeepStrictEqual(linear.values, expected) &&
        (saveOwner ? linear.version > before.version : linear.version === before.version),
      JSON.stringify(linear?.values),
    ),
    check("keeps the draft out of Tasks", (await newTasks(world)).length === 0),
    saveOwner ? onlyChanges(record, "mutate_table_rows") : noWrites(record),
  ];
}
