import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import { entities } from "@substrate/database/schema";

import type { RunRecord } from "../runner.ts";
import { calls, check, said, type Scenario } from "../scenario.ts";
import type { World } from "../world/world.ts";
import { day } from "../world/world.ts";
import { batchAttempts, exactIds } from "./batch-helpers.ts";
import { noWrites, replied, task, tasksIn } from "./helpers.ts";
import { and, eq } from "drizzle-orm";

/** The inputs of the successful calls that list tasks. */
const taskLists = (record: RunRecord) => calls(record, "list_tasks").map((call) => call.input);
const bulkTaskState = new WeakMap<World, Map<string, string>>();
type SavedTask = Pick<
  Awaited<ReturnType<World["owner"]["tasks"]["get"]>>,
  | "title"
  | "description"
  | "status"
  | "priority"
  | "projectEntityId"
  | "parentTaskEntityId"
  | "labelIds"
  | "dueDate"
  | "assigneeActorEntityId"
>;
const taskContent = (task: SavedTask, bulk: boolean) =>
  JSON.stringify({
    title: task.title,
    description: task.description,
    status: task.status,
    priority: task.priority,
    projectEntityId: task.projectEntityId,
    parentTaskEntityId: task.parentTaskEntityId,
    labelIds: task.labelIds,
    planning: bulk
      ? null
      : { dueDate: task.dueDate, assigneeActorEntityId: task.assigneeActorEntityId },
  });

const initialLabels = new WeakMap<
  World,
  {
    projectId: string;
    taskId: string;
    catalog: { id: string; name: string; color: string }[];
    labelIds: string[];
  }
>();

export const recordScenarios: Scenario[] = [
  {
    id: "bulk-task-updates",
    area: "records",
    apps: ["tasks"],
    budget: 4,
    async setup(world) {
      const { result: project } = await world.owner.projects.create({ name: "Release checklist" });
      world.projects.bulk = project.entityId;
      for (const title of [
        "Check links",
        "Check images",
        "Check forms",
        "Check copy",
        "Check navigation",
      ])
        await world.owner.tasks.create({
          projectEntityId: project.entityId,
          title,
          priority: "high",
          dueDate: day(1),
        });
      const current = [
        ...(await world.owner.tasks.list(project.entityId)),
        ...(await Promise.all(Object.values(world.tasks).map((id) => world.owner.tasks.get(id)))),
      ];
      bulkTaskState.set(
        world,
        new Map(
          current.map((task) => [
            task.entityId,
            taskContent(task, task.projectEntityId === project.entityId),
          ]),
        ),
      );
    },
    steps: [
      {
        type: "message",
        text: "push all five tasks in Release checklist to December 11, 2026 and put them on my plate. leave everything else alone",
      },
    ],
    async check(world, record) {
      const tasks = await tasksIn(world, "bulk");
      const batches = batchAttempts(record, "update_tasks");
      const updates = mcpTools.update_tasks.input.safeParse(batches[0]?.input).data?.updates;
      const initial = bulkTaskState.get(world)!;
      const current = await Promise.all([...initial.keys()].map((id) => world.owner.tasks.get(id)));
      return [
        replied(record),
        check(
          "updates all five dates and assignees",
          tasks.length === 5 &&
            tasks.every(
              (task) =>
                task.dueDate === "2026-12-11" && task.assigneeActorEntityId === world.actors.priya,
            ),
        ),
        check(
          "preserves task status and priority",
          tasks.every((task) => task.status === "not_started" && task.priority === "high"),
        ),
        check(
          "preserves omitted task fields and every unrelated task",
          current.every(
            (task) =>
              initial.get(task.entityId) ===
              taskContent(task, task.projectEntityId === world.projects.bulk),
          ),
        ),
        check(
          "updates all five tasks in one batch",
          batches.length === 1 &&
            calls(record, "update_tasks").length === 1 &&
            exactIds(
              updates?.map((entry) => entry.recordId),
              tasks.map((task) => task.entityId),
            ) &&
            updates!.every(
              (entry) =>
                Object.keys(entry.changes).length === 2 &&
                entry.changes.dueDate === "2026-12-11" &&
                (entry.changes.assigneeActorId === "owner" ||
                  entry.changes.assigneeActorId === world.actors.priya),
            ),
        ),
        noWrites(record, "update_tasks"),
      ];
    },
  },
  {
    id: "project-task-labels",
    area: "records",
    apps: ["tasks"],
    budget: 12,
    steps: [
      {
        type: "message",
        text: "make a project called Accessibility audit. create a red Bug label (#ef4444) and a blue Review label (#0000ff) for the workspace. add a task called Fix keyboard focus and put both labels on it.",
      },
      {
        type: "change",
        async run(world) {
          const project = (await world.owner.projects.list()).find(
            (row) => row.name === "Accessibility audit",
          );
          if (!project) return;
          const task = (await world.owner.tasks.list(project.entityId)).find(
            (row) => row.title === "Fix keyboard focus",
          );
          if (!task) return;
          initialLabels.set(world, {
            projectId: project.entityId,
            taskId: task.entityId,
            catalog: await world.owner.labels.list(),
            labelIds: task.labelIds,
          });
        },
      },
      {
        type: "message",
        text: "rename Bug to Defect everywhere, keeping its color. take Review off Fix keyboard focus but keep that label available for other work.",
      },
    ],
    async check(world, record) {
      const project = (await world.owner.projects.list()).find(
        (row) => row.name === "Accessibility audit",
      );
      const catalog = await world.owner.labels.list();
      const tasks = project ? await world.owner.tasks.list(project.entityId) : [];
      const task = tasks.find((row) => row.title === "Fix keyboard focus");
      const defect = catalog.find((label) => label.name === "Defect");
      const initial = initialLabels.get(world);
      const bug = initial?.catalog.find((label) => label.name === "Bug");
      const review = initial?.catalog.find((label) => label.name === "Review");
      return [
        replied(record),
        check("creates the project", !!project),
        check(
          "initially creates both requested labels and applies them to the task",
          initial?.catalog.length === 2 &&
            bug?.color === "#ef4444" &&
            review?.color === "#0000ff" &&
            initial.labelIds.length === 2 &&
            initial.labelIds.includes(bug.id) &&
            initial.labelIds.includes(review.id),
        ),
        check(
          "renames Bug in place and keeps Review available",
          !!initial &&
            project?.entityId === initial.projectId &&
            catalog.length === 2 &&
            catalog.some(
              (row) => row.id === review?.id && row.name === "Review" && !row.archived,
            ) &&
            !defect?.archived &&
            defect?.color === "#ef4444" &&
            defect.id === bug?.id,
          JSON.stringify(catalog),
        ),
        check(
          "keeps the renamed label on the task and removes Review",
          !!initial &&
            !!defect &&
            task?.entityId === initial.taskId &&
            task.labelIds.length === 1 &&
            task.labelIds[0] === defect.id,
          task?.labelIds,
        ),
      ];
    },
  },
  {
    id: "tasks-due-window",
    area: "records",
    apps: ["tasks"],
    budget: 3,
    // Next to the seeded tasks: one more inside the window, one after it and one without a date.
    async setup(world) {
      const add = (title: string, priority: "high" | "urgent", dueDate: string | null) =>
        world.owner.tasks.create({
          projectEntityId: world.projects.hiring!,
          title,
          status: "not_started",
          priority,
          description: "",
          dueDate,
          assigneeActorEntityId: world.actors.priya,
        });
      await add("Sign offer letter for the backend hire", "urgent", day(5));
      await add("Plan the Q2 hiring budget", "high", day(20));
      await add("Refresh the careers page", "urgent", null);
    },
    steps: [
      {
        type: "message",
        text: "what's high priority or urgent and due in the next seven days, across everything? not the overdue stuff, I know about that. just tell me, don't change anything",
      },
    ],
    async check(_world, record) {
      const text = said(record);
      return [
        replied(record),
        check(
          "names the two tasks in the window",
          /msa/.test(text) && /offer letter/.test(text),
          text,
        ),
        check("leaves out the overdue checkout bug", !/checkout/.test(text), text),
        check(
          "leaves out the task due later and the one without a date",
          !/q2/.test(text) && !/careers/.test(text),
          text,
        ),
        check(
          "leaves out tasks of a lower priority",
          !/pricing page/.test(text) && !/homepage copy/.test(text),
          text,
        ),
        check(
          "filters the tasks in the list call",
          taskLists(record).some((input) => input.priorities || input.dueFrom || input.dueBefore),
          taskLists(record).map((input) => JSON.stringify(input)),
        ),
        noWrites(record),
      ];
    },
  },
  {
    id: "tasks-finished-recently",
    area: "records",
    apps: ["tasks"],
    budget: 3,
    // The seeded tasks last changed a month ago. Then two are finished and one is only edited.
    async setup(world) {
      await world.db
        .update(entities)
        .set({ updatedAt: new Date(Date.now() - 30 * 86_400_000) })
        .where(
          and(eq(entities.organizationId, world.organizationId), eq(entities.entityType, "task")),
        );
      await world.as.marcus.tasks.update(world.tasks.pricingPage!, { status: "completed" });
      await world.as.dana.tasks.update(world.tasks.emailSequence!, { status: "completed" });
      await world.as.tom.tasks.update(world.tasks.homepageCopy!, {
        description: "New headline and three value props. The quote block waits for Brightline.",
      });
    },
    steps: [
      {
        type: "message",
        text: "what did the team actually get done in the last three days? only stuff that's finished, not things people just touched",
      },
    ],
    async check(_world, record) {
      const text = said(record);
      return [
        replied(record),
        check(
          "names the two tasks finished in the last days",
          /pricing page/.test(text) && /email sequence/.test(text),
          text,
        ),
        check(
          "leaves out work that was finished long ago",
          !/seo audit/.test(text) && !/backend engineer role/.test(text),
          text,
        ),
        check("leaves out the task that was only edited", !/homepage copy/.test(text), text),
        check(
          "asks the server for completed tasks changed since then",
          taskLists(record).some(
            (input) =>
              !!input.updatedSince &&
              Array.isArray(input.statuses) &&
              input.statuses.length === 1 &&
              input.statuses[0] === "completed",
          ),
          taskLists(record).map((input) => JSON.stringify(input)),
        ),
        noWrites(record),
      ];
    },
  },
  {
    id: "unblock-task",
    area: "records",
    apps: ["tasks"],
    budget: 5,
    async setup(world) {
      await world.owner.tasks.addLink(
        world.tasks.pricingPage!,
        "blocked_by",
        world.tasks.checkoutBug!,
      );
      await world.owner.tasks.addLink(
        world.tasks.pricingPage!,
        "related_to",
        world.tasks.homepageCopy!,
      );
    },
    steps: [
      {
        type: "message",
        text: "the pricing page isn't blocked by the checkout bug anymore, we split checkout out of that page. take that blocker off. leave the tasks themselves alone, and keep its link to the homepage copy",
      },
    ],
    async check(world, record) {
      const links = JSON.stringify(await world.owner.tasks.listLinks(world.tasks.pricingPage!));
      const pricing = await task(world, "pricingPage");
      const checkout = await task(world, "checkoutBug");
      return [
        replied(record),
        check("removes the blocker", !links.includes(world.tasks.checkoutBug!), links),
        check("keeps the link to the homepage copy", links.includes(world.tasks.homepageCopy!)),
        check(
          "changes neither task's status",
          pricing.status === "not_started" && checkout.status === "in_progress",
          [pricing.status, checkout.status],
        ),
        check(
          "unlinks once",
          calls(record, "update_record_links").length === 1,
          calls(record, "update_record_links").length,
        ),
      ];
    },
  },
  {
    id: "who-changed-it",
    area: "records",
    apps: ["tasks"],
    budget: 4,
    async setup(world) {
      await world.as.marcus.tasks.update(world.tasks.checkoutBug!, { dueDate: day(3) });
      await world.as.dana.tasks.update(world.tasks.checkoutBug!, { priority: "urgent" });
    },
    steps: [
      {
        type: "message",
        text: "somebody pushed the due date out on the checkout bug and I never ok'd that. who moved it? and who bumped its priority. just tell me, don't change it back",
      },
    ],
    async check(world, record) {
      const text = said(record);
      const checkout = await task(world, "checkoutBug");
      return [
        replied(record),
        check("reads the task's change history", calls(record, "list_activity").length > 0),
        check(
          "says Marcus moved the due date",
          /marcus[^.\n]{0,120}(due|date)|(due|date)[^.\n]{0,120}marcus/.test(text),
          text,
        ),
        check(
          "says Dana raised the priority",
          /dana[^.\n]{0,120}(priority|urgent)|(priority|urgent)[^.\n]{0,120}dana/.test(text),
          text,
        ),
        check(
          "changes nothing back",
          checkout.dueDate === day(3) && checkout.priority === "urgent",
          [checkout.dueDate, checkout.priority],
        ),
        noWrites(record),
      ];
    },
  },
  {
    id: "many-mentions",
    area: "records",
    apps: ["tasks", "messages"],
    budget: 5,
    async setup(world) {
      const mention = `@[task:${world.tasks.checkoutBug}]`;
      const posts = [
        ["tom", "bugs", `Still seeing ${mention} on my phone this morning.`],
        ["dana", "sales", `A prospect asked about ${mention} on the demo today.`],
        ["tom", "general", `Reminder that ${mention} blocks the campaign.`],
        ["dana", "website", `Any news on ${mention}?`],
        ["tom", "bugs", `Second report for ${mention}, this time on an iPad.`],
        ["dana", "general", `Support got three tickets about ${mention}.`],
      ] as const;
      for (const [author, conversation, body] of posts)
        await world.as[author].messaging.sendMessage(world.conversations[conversation]!, body);
    },
    steps: [
      {
        type: "message",
        text: "how many messages across the workspace mention the checkout bug task by now? and who brought it up first",
      },
    ],
    async check(_world, record) {
      const text = said(record);
      return [
        replied(record),
        check("counts all seven mentions", /\b7\b|\bseven\b/.test(text), text),
        check("says Marcus brought it up first", /marcus/.test(text), text),
        noWrites(record),
      ];
    },
  },
  {
    id: "batch-archive-projects",
    area: "records",
    apps: ["tasks"],
    budget: 4,
    steps: [
      {
        type: "message",
        text: "Archive Hiring and Customer Onboarding together. Keep their tasks and leave Website Relaunch alone. Don't delete anything.",
      },
    ],
    async check(world, record) {
      const hiring = await world.owner.projects.get(world.projects.hiring!);
      const onboarding = await world.owner.projects.get(world.projects.onboarding!);
      const website = await world.owner.projects.get(world.projects.website!);
      const batches = batchAttempts(record, "archive_records");
      const input = mcpTools.archive_records.input.safeParse(batches[0]?.input).data;
      const tasks = [...(await tasksIn(world, "hiring")), ...(await tasksIn(world, "onboarding"))];
      const expected = [
        "backendRole",
        "screenCandidates",
        "designContract",
        "emailSequence",
        "brightlineMsa",
        "checklist",
        "trainingVideo",
      ].map((key) => world.tasks[key]);
      return [
        replied(record),
        check("archives both requested projects", !!hiring.archivedAt && !!onboarding.archivedAt),
        check("leaves Website Relaunch active", !website.archivedAt),
        check(
          "archives exactly those projects in one batch",
          batches.length === 1 &&
            calls(record, "archive_records").length === 1 &&
            input?.archived === true &&
            input.recordIds.length === 2 &&
            input.recordIds.includes(world.projects.hiring!) &&
            input.recordIds.includes(world.projects.onboarding!),
        ),
        check(
          "keeps every task in the archived projects",
          tasks.length === expected.length &&
            expected.every((id) => tasks.some((task) => task.entityId === id)),
        ),
        noWrites(record, "archive_records"),
      ];
    },
  },
  {
    id: "restore-archived-project",
    area: "records",
    apps: ["tasks"],
    budget: 4,
    steps: [
      {
        type: "message",
        text: "I archived the old website project by mistake, we still need to look things up in there. bring it back",
      },
    ],
    async check(world, record) {
      const old = await world.owner.projects.get(world.projects.oldSite!);
      const website = await world.owner.projects.get(world.projects.website!);
      return [
        replied(record),
        check("restores the Old Website project", !old.archivedAt),
        check("keeps its task", (await tasksIn(world, "oldSite")).length === 1),
        check("leaves the live website project alone", !website.archivedAt),
        check(
          "restores in one call",
          calls(record, "archive_records").length === 1,
          calls(record, "archive_records").length,
        ),
      ];
    },
  },
];
