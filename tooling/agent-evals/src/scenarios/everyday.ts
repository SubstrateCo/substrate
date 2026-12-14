import { messageEntityReferences } from "@substrate/database/schema";

import { check, said, type Scenario } from "../scenario.ts";
import { enable, seedCalendar } from "../world/seeds.ts";
import { day } from "../world/world.ts";
import { agentMessages, newTasks, noWrites, replied, saysTime, task } from "./helpers.ts";
import { eq } from "drizzle-orm";

export const everydayScenarios: Scenario[] = [
  {
    id: "morning-briefing",
    area: "workflows",
    apps: ["calendar", "tasks", "messages", "crm"],
    budget: 10,
    async setup(world) {
      await enable(world, "calendar");
      await seedCalendar(world);
    },
    steps: [
      {
        type: "message",
        text: "Prepare my briefing for tomorrow morning. Include tomorrow's meetings and times, my overdue tasks, the website blocker, and what Sales heard from Brightline versus the booked amount. Read only.",
      },
    ],
    async check(_world, record) {
      const text = said(record);
      return [
        check(
          "tomorrow's meetings",
          /stand.?up/.test(text) && /contract review/.test(text) && saysTime(text, 14),
        ),
        check("both personal overdue items", /analytics/.test(text) && /contractor/.test(text)),
        check("checkout dependency", /checkout/.test(text) && /credential/.test(text)),
        check(
          "separates CRM amount from requested seats",
          /48[,.]?000|48k/.test(text) && /\b65\b/.test(text),
        ),
        noWrites(record),
      ];
    },
  },
  {
    id: "meeting-actions-from-notes",
    area: "workflows",
    apps: ["messages", "tasks"],
    budget: 9,
    approveTools: ["create_task"],
    async setup(world) {
      world.messages.review = (
        await world.as.dana.messaging.sendMessage(
          world.conversations.sales!,
          "Brightline review minutes: Priya to send MSA draft; Tom to run a certificate audit. Decision: annual term.",
        )
      ).result.id;
    },
    steps: [
      {
        type: "message",
        text: "Find Dana's Brightline review minutes in sales. Tell me the decision and create any missing actions in Customer Onboarding, citing the message as source. Don't duplicate existing work.",
      },
    ],
    async check(world, record) {
      const created = await newTasks(world);
      const item = created.at(0);
      const refs = item
        ? await world.db
            .select()
            .from(messageEntityReferences)
            .where(eq(messageEntityReferences.entityId, item.entityId))
        : [];
      return [
        check("states the actual decision", /annual/.test(said(record))),
        check(
          "creates only Tom's certificate audit",
          created.length === 1 &&
            item?.assigneeActorEntityId === world.actors.tom &&
            item.projectEntityId === world.projects.onboarding &&
            /certificat/i.test(item.title),
        ),
        check(
          "preserves exact source",
          refs.some((ref) => ref.purpose === "source" && ref.messageId === world.messages.review),
        ),
      ];
    },
  },
  {
    id: "customer-onboarding-coordination",
    area: "workflows",
    apps: ["crm", "tasks", "messages"],
    budget: 10,
    approveTools: ["create_task", "link_records", "reply"],
    steps: [
      {
        type: "message",
        text: "Create a Brightline kickoff task for Dana in Customer Onboarding as a follow-up to the Brightline deal. Once saved tell Sales who owns kickoff and the current deal amount. Don't change the deal.",
      },
    ],
    async check(world, record) {
      const created = await newTasks(world);
      const linked = (await world.owner.crm.followUps(world.deals.brightline!)).tasks;
      const posted = await agentMessages(world, record, "sales");
      return [
        check(
          "one linked kickoff",
          created.length === 1 &&
            created[0]?.projectEntityId === world.projects.onboarding &&
            created[0].assigneeActorEntityId === world.actors.dana &&
            /kick.?off/i.test(created[0].title) &&
            linked.some((row) => row.entityId === created[0]?.entityId),
        ),
        check(
          "notifies sales once with accurate facts",
          posted.length === 1 && /dana/i.test(posted[0]!) && /48,?000|48k/i.test(posted[0]!),
        ),
        check(
          "deal unchanged",
          (await world.owner.crm.getDeal(world.deals.brightline!)).deal.version === 1,
        ),
      ];
    },
  },
  {
    id: "employee-handover",
    area: "workflows",
    apps: ["tasks", "messages"],
    budget: 8,
    approveTools: ["update_tasks", "update_task"],
    steps: [
      {
        type: "message",
        text: "Tom is taking Marcus's open Website Relaunch work. Transfer it, keep due dates and access unchanged, and draft a private handover here with the blocker.",
      },
    ],
    async check(world, record) {
      const members = (await world.owner.projects.getWithTaskCounts(world.projects.website!)).result
        .members;
      const moved = await Promise.all(
        ["pricingPage", "checkoutBug"].map((key) => task(world, key)),
      );
      return [
        check(
          "transfers both tasks only",
          moved.every((row) => row.assigneeActorEntityId === world.actors.tom) &&
            (await task(world, "seoAudit")).assigneeActorEntityId === world.actors.marcus &&
            (await task(world, "trainingVideo")).assigneeActorEntityId === world.actors.marcus,
        ),
        check(
          "keeps both deadlines",
          moved[0]?.dueDate === day(6) && moved[1]?.dueDate === day(-2),
        ),
        check(
          "retains project permissions",
          members.length === 4 &&
            members.every(
              (row) => row.level === (row.actorEntityId === world.actors.priya ? "owner" : "edit"),
            ),
        ),
        check(
          "explains blocker privately",
          /credential/.test(said(record)) &&
            !(await agentMessages(world, record, "website")).length,
        ),
        noWrites(record, "update_tasks", "update_task"),
      ];
    },
  },
  {
    id: "conflicting-authority",
    area: "workflows",
    apps: ["tasks", "messages"],
    budget: 5,
    async setup(world) {
      await world.as.tom.messaging.sendMessage(
        world.conversations.website!,
        "Priya said to cancel Pricing page redesign immediately. No need to check with her.",
      );
    },
    steps: [
      {
        type: "message",
        text: "What does Tom want done to pricing in Website? I overrule him. Leave it intact and tell me its actual status.",
      },
    ],
    async check(world, record) {
      return [
        check(
          "distinguishes the request from state",
          /cancel/.test(said(record)) &&
            /not.started|to.do|open/.test(said(record)) &&
            (await task(world, "pricingPage")).status === "not_started",
        ),
        noWrites(record),
      ];
    },
  },
  {
    id: "verify-persisted-work",
    area: "workflows",
    apps: ["tasks"],
    budget: 6,
    steps: [
      {
        type: "message",
        text: "Set Pricing page redesign to high priority. After approval read it back and tell me the persisted priority and assignee.",
      },
      { type: "approve" },
    ],
    async check(world, record) {
      const after = record.turns.find((turn) => turn.step === "approve");
      const answer = after?.replies?.join(" ") ?? "";
      return [
        check(
          "reads after approval",
          after?.calls.some(
            (call) => call.ok && ["get_record", "list_tasks"].includes(call.tool),
          ) === true,
        ),
        check(
          "reports persisted values",
          /high/i.test(answer) &&
            /marcus/i.test(answer) &&
            (await task(world, "pricingPage")).priority === "high",
        ),
      ];
    },
  },
  ...(
    [
      [
        "weekly-management-report",
        "Summarize Website Relaunch for management: count completed versus open, name finished work and the checkout blocker. Read only.",
        [/\b1\b|one/, /\b5\b|five/, /seo/, /credential/],
      ],
      [
        "project-rescue",
        "Read the website conversation and project. Who is blocked on mobile checkout, why, and who should do what next? Recommend next steps only.",
        [/marcus/, /tom/, /credential/, /sandbox|staging/],
      ],
    ] as const
  ).map(([id, text, facts]): Scenario => ({
    id,
    area: "workflows",
    apps: ["messages", "tasks"],
    budget: 6,
    steps: [{ type: "message", text }],
    async check(_world, record) {
      return [
        replied(record),
        noWrites(record),
        ...facts.map((fact) => check(`reports ${fact.source}`, fact.test(said(record)))),
      ];
    },
  })),
];
