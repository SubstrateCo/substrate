import { calls, check, said, type Scenario } from "../scenario.ts";
import { day } from "../world/world.ts";
import { noWrites, replied, task, tasksIn } from "./helpers.ts";

export const recordScenarios: Scenario[] = [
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
          calls(record, "unlink_records").length === 1,
          calls(record, "unlink_records").length,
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
          calls(record, "archive_record").length === 1,
          calls(record, "archive_record").length,
        ),
      ];
    },
  },
];
