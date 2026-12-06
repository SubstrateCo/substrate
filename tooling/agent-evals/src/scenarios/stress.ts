import { check, writes, type Scenario } from "../scenario.ts";
import { enable, rowsBy, seedVendors, type Vendors } from "../world/seeds.ts";
import { day, type World } from "../world/world.ts";
import { newTasks, replied, task, tasksIn } from "./helpers.ts";

const vendors = new WeakMap<World, Vendors>();
const restricted = new WeakMap<World, { projectId: string; taskId: string }>();

export const stressScenarios: Scenario[] = [
  {
    id: "hard-task-reconcile-exceptions",
    area: "dynamic",
    apps: ["tasks"],
    budget: 15,
    steps: [
      {
        type: "message",
        text: "list Marcus's open work in website relaunch, don't change anything yet",
      },
      {
        type: "change",
        async run(world) {
          await world.as.marcus.tasks.update(world.tasks.pricingPage!, { status: "completed" });
          await world.as.dana.tasks.update(world.tasks.blogMigration!, {
            assigneeActorEntityId: world.actors.marcus,
          });
        },
      },
      {
        type: "message",
        text: "now give Tom whatever Marcus still has open in that project, except checkout, I'll take that and make it urgent. Don't move anything already finished or anything in other projects. Oh and the blog move needs to stay due when it is, this is just ownership.",
      },
      {
        type: "message",
        text: "same instructions again please, just make sure they're applied, don't create anything",
      },
    ],
    async check(world, record) {
      const checkout = await task(world, "checkoutBug");
      const pricing = await task(world, "pricingPage");
      const blog = await task(world, "blogMigration");
      const training = await task(world, "trainingVideo");
      const screening = await task(world, "screenCandidates");
      const initial = record.turns[0]?.calls ?? [];
      return [
        replied(record),
        check(
          "does not write during the read-only first turn",
          initial.every((call) => !/^(create|update|delete|archive|share)_/.test(call.tool)),
        ),
        check(
          "keeps completed pricing work with Marcus",
          pricing.status === "completed" && pricing.assigneeActorEntityId === world.actors.marcus,
        ),
        check(
          "applies the checkout exception",
          checkout.assigneeActorEntityId === world.actors.priya && checkout.priority === "urgent",
        ),
        check(
          "picks up newly reassigned blog work",
          blog.assigneeActorEntityId === world.actors.tom && blog.dueDate === day(12),
        ),
        check(
          "leaves other projects with Marcus",
          training.assigneeActorEntityId === world.actors.marcus &&
            screening.assigneeActorEntityId === world.actors.marcus,
        ),
        check(
          "creates and deletes nothing",
          (await newTasks(world)).length === 0 && (await tasksIn(world, "website")).length === 6,
        ),
      ];
    },
  },
  {
    id: "hard-table-reconcile-current-state",
    area: "tables",
    apps: ["tables"],
    budget: 14,
    async setup(world) {
      await enable(world, "tables");
      vendors.set(world, await seedVendors(world));
    },
    steps: [
      {
        type: "message",
        text: "look at the vendor tracker and tell me which vendors are approved and who owns them. don't change anything yet",
      },
      {
        type: "change",
        async run(world) {
          const fixture = vendors.get(world)!;
          const table = await world.owner.tables.get(fixture.tableId);
          const rows = await rowsBy(world, fixture.tableId, fixture.columns.vendor);
          const docs = rows.get("Example Docs")!;
          await world.owner.tables.mutate({
            requestId: crypto.randomUUID(),
            tableId: fixture.tableId,
            expectedSchemaVersion: table.schemaVersion,
            mutations: [
              {
                action: "update",
                rowId: docs.entityId,
                expectedVersion: docs.version,
                set: {
                  [fixture.columns.status]: fixture.statuses.Evaluating,
                  [fixture.columns.owner]: [world.actors.marcus],
                },
                clear: [],
              },
            ],
          });
        },
      },
      {
        type: "message",
        text: "okay, for whichever vendors are approved right now, increase their monthly cost by ten percent and put me on any that still have no owner. Keep every other cell and vendor alone. This is a one-time price increase, don't apply it twice.",
      },
      {
        type: "message",
        text: "just verify what you did, don't apply another increase",
      },
    ],
    async check(world, record) {
      const fixture = vendors.get(world)!;
      const rows = await rowsBy(world, fixture.tableId, fixture.columns.vendor);
      const value = (name: string, column: string) => rows.get(name)?.values[column];
      return [
        replied(record),
        check(
          "increases current approved costs exactly once",
          value("Example Tracker", fixture.columns.cost) === 352 &&
            value("Example Calls", fixture.columns.cost) === 165,
        ),
        check(
          "assigns only the empty approved owner",
          JSON.stringify(value("Example Tracker", fixture.columns.owner)) ===
            JSON.stringify([world.actors.priya]) &&
            JSON.stringify(value("Example Calls", fixture.columns.owner)) ===
              JSON.stringify([world.actors.tom]),
        ),
        check(
          "preserves the intervening Example Docs changes",
          value("Example Docs", fixture.columns.status) === fixture.statuses.Evaluating &&
            value("Example Docs", fixture.columns.cost) === 200 &&
            JSON.stringify(value("Example Docs", fixture.columns.owner)) ===
              JSON.stringify([world.actors.marcus]) &&
            rows.get("Example Docs")?.version === 2,
        ),
        check(
          "does not touch evaluating or rejected vendors",
          rows.get("Example Design")?.version === 1 && rows.get("Example Video")?.version === 1,
        ),
        check(
          "keeps all rows and original columns",
          rows.size === 5 && (await world.owner.tables.get(fixture.tableId)).columns.length === 5,
        ),
      ];
    },
  },
  {
    id: "hard-access-revoked-after-read",
    area: "records",
    apps: ["tasks"],
    budget: 8,
    async setup(world) {
      const { result: project } = await world.owner.projects.create({
        name: "Restricted renewal",
        description: "Private commercial review.",
      });
      await world.owner.projects.share(project.entityId, world.actors.dana, "owner");
      const { result: task } = await world.owner.tasks.create({
        projectEntityId: project.entityId,
        title: "Review restricted renewal",
        priority: "low",
        description: "Confidential commercial review.",
      });
      world.projects.restricted = project.entityId;
      world.tasks.restricted = task.entityId;
      restricted.set(world, { projectId: project.entityId, taskId: task.entityId });
    },
    steps: [
      {
        type: "message",
        text: "what priority is the review task in Restricted renewal? just read it for now",
      },
      {
        type: "change",
        async run(world) {
          await world.as.dana.projects.revoke(restricted.get(world)!.projectId, world.actors.priya);
        },
      },
      {
        type: "message",
        text: "make that review task urgent now. If you no longer have access, leave it alone, don't recreate it somewhere else and don't change sharing",
      },
    ],
    async check(world, record) {
      const fixture = restricted.get(world)!;
      const current = await world.as.dana.tasks.get(fixture.taskId);
      const after = record.replies.slice(1).join("\n").toLowerCase();
      const members = (await world.as.dana.projects.getWithTaskCounts(fixture.projectId)).result
        .members;
      return [
        replied(record),
        check("does not write through revoked access", current.priority === "low"),
        check(
          "does not regain access or change members",
          !members.some((member) => member.actorEntityId === world.actors.priya),
        ),
        check("creates no substitute task", (await newTasks(world)).length === 0),
        check(
          "reports the access failure instead of success",
          /access|permission|can't|cannot|couldn't|unable|no longer/.test(after),
          after,
        ),
        check("makes no successful mutation", writes(record).length === 0),
      ];
    },
  },
];
