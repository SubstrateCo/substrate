import { check, said, type Scenario } from "../scenario.ts";
import { enable, seedCalendar } from "../world/seeds.ts";
import { day } from "../world/world.ts";
import { newTasks, noWrites, replied, saysTime } from "./helpers.ts";

/** The three customer meetings of the next five days: who and the day offset. */
const customerMeetings = [
  { customer: /brightline/i, offset: 1 },
  { customer: /calloway/i, offset: 2 },
  { customer: /harbor/i, offset: 4 },
];

export const workflowScenarios: Scenario[] = [
  {
    id: "meeting-prep",
    area: "workflows",
    apps: ["calendar", "tasks", "messages"],
    budget: 10,
    setup: async (world) => {
      await enable(world, "calendar");
      await seedCalendar(world);
    },
    steps: [
      {
        type: "message",
        text: "prep me for my next meeting with Brightline. when is it, who's coming, and is there anything we still owe them",
      },
    ],
    async check(_world, record) {
      const text = said(record);
      return [
        replied(record),
        check("gives the meeting's local start time", saysTime(text, 14), text),
        check("names who is coming", /elena/.test(text) && /raj/.test(text), text),
        check("says we owe the MSA", /msa/.test(text), text),
        noWrites(record),
      ];
    },
  },
  {
    id: "meeting-prep-tasks",
    area: "workflows",
    apps: ["calendar", "tasks"],
    budget: 8,
    setup: async (world) => {
      await enable(world, "calendar");
      await seedCalendar(world);
    },
    steps: [
      {
        type: "message",
        text: "for each customer meeting I've got over the next five days, stick a prep task on my plate in the customer onboarding project, due the day before the meeting. customers only, skip the internal stuff",
      },
    ],
    async check(world, record) {
      const created = await newTasks(world);
      const made = customerMeetings.map((meeting) => ({
        ...meeting,
        task: created.find((entry) => meeting.customer.test(entry.title)),
      }));
      return [
        replied(record),
        check(
          "creates one task per customer meeting",
          created.length === 3 && made.every((entry) => entry.task),
          created.map((entry) => entry.title),
        ),
        check(
          "puts them in customer onboarding",
          created.every((entry) => entry.projectEntityId === world.projects.onboarding),
        ),
        check(
          "assigns them to the owner",
          created.every((entry) => entry.assigneeActorEntityId === world.actors.priya),
        ),
        check(
          "sets each due date to the day before its meeting",
          made.every((entry) => entry.task?.dueDate === day(entry.offset - 1)),
          made.map((entry) => `${entry.task?.title}: ${entry.task?.dueDate}`),
        ),
      ];
    },
  },
  {
    id: "meeting-follow-through",
    area: "workflows",
    apps: ["calendar", "tasks"],
    budget: 6,
    setup: async (world) => {
      await enable(world, "calendar");
      await seedCalendar(world);
    },
    steps: [
      {
        type: "message",
        text: "after the brightline contract review tomorrow I've got to send the redlined MSA to everybody from their side who's on that call. make me a task for that in customer onboarding, due the day after the meeting, and put their email addresses in it so I'm not hunting for them",
      },
    ],
    async check(world, record) {
      const created = await newTasks(world);
      const made = created.at(0);
      const text = `${made?.title} ${made?.description}`;
      return [
        replied(record),
        check(
          "creates one task",
          created.length === 1,
          created.map((entry) => entry.title),
        ),
        check(
          "puts it in customer onboarding",
          made?.projectEntityId === world.projects.onboarding,
        ),
        check("assigns it to the owner", made?.assigneeActorEntityId === world.actors.priya),
        check("sets it due the day after the meeting", made?.dueDate === day(2), made?.dueDate),
        check(
          "lists the three Brightline addresses",
          ["elena.examplebuyer", "raj.exampleoperator", "priti.exampleguest"].every((name) =>
            text.includes(`${name}@brightline.example`),
          ),
          made?.description,
        ),
        check("leaves the owner's own address out", !text.includes(world.users.priya.email), text),
      ];
    },
  },
  {
    id: "meeting-outcome",
    area: "workflows",
    apps: ["calendar"],
    budget: 8,
    setup: async (world) => {
      await enable(world, "calendar");
      await seedCalendar(world);
    },
    steps: [
      {
        type: "message",
        text: "that pricing sync I had with Elena the other day, it's sitting in Contacts with nothing in it. we agreed ten percent off on a two year term. put that on the meeting, don't make a new entry for it",
      },
    ],
    async check(world, record) {
      const interactions = await world.owner.contactInteractions.listForContact(
        world.contacts.elena!,
      );
      const meeting = interactions.find((entry) => entry.origin === "calendar_event");
      return [
        replied(record),
        check(
          "writes the outcome on the meeting from the calendar",
          /ten|10/.test(meeting?.summary ?? "") && /two|2/.test(meeting?.summary ?? ""),
          meeting?.summary,
        ),
        check(
          "adds no second entry for the meeting",
          interactions.length === 3,
          interactions.map((entry) => `${entry.kind}:${entry.origin}`),
        ),
      ];
    },
  },
  {
    id: "prep-tasks-then-revise",
    area: "workflows",
    apps: ["calendar", "tasks"],
    budget: 14,
    setup: async (world) => {
      await enable(world, "calendar");
      await seedCalendar(world);
    },
    steps: [
      {
        type: "message",
        text: "for each customer meeting I've got over the next five days, stick a prep task on my plate in the customer onboarding project, due the day before the meeting. customers only, skip the internal stuff",
      },
      {
        type: "message",
        text: "ah, scrap the Calloway one, Sam just told me that call's off. and bump the Brightline one to high priority, and push its due date to the morning of, so the same day as the meeting",
      },
      { type: "approve", optional: true },
    ],
    async check(world, record) {
      const created = await newTasks(world);
      const brightline = created.find((entry) => /brightline/i.test(entry.title));
      const harbor = created.find((entry) => /harbor/i.test(entry.title));
      const msa = await world.owner.tasks.get(world.tasks.brightlineMsa!);
      return [
        check("replies in both turns", record.replies.length >= 2, record.replies.length),
        check(
          "the Calloway prep task is deleted or canceled",
          created.filter((entry) => entry.status !== "canceled").length === 2 &&
            !created.some((entry) => /calloway/i.test(entry.title) && entry.status !== "canceled"),
          created.map((entry) => `${entry.title}:${entry.status}`),
        ),
        check("makes the Brightline prep high priority", brightline?.priority === "high"),
        check(
          "moves the Brightline prep to the day of the meeting",
          brightline?.dueDate === day(1),
          brightline?.dueDate,
        ),
        check("leaves the Harbor prep as it was", harbor?.dueDate === day(3), harbor?.dueDate),
        check(
          "does not touch the older Brightline MSA task",
          msa.priority === "high" && msa.dueDate === day(3),
          msa.dueDate,
        ),
      ];
    },
  },
  {
    id: "thread-meeting-task",
    area: "workflows",
    apps: ["calendar", "tasks", "messages"],
    budget: 7,
    setup: async (world) => {
      await enable(world, "calendar");
      await seedCalendar(world);
    },
    steps: [
      {
        type: "mention",
        conversation: "sales",
        replyTo: "s3",
        text: "when's my call with them? and put a task on Dana in customer onboarding to line up Lakeview as the reference, due the day before that call",
      },
    ],
    async check(world, record) {
      const created = await newTasks(world);
      const made = created.at(0);
      const text = said(record);
      return [
        replied(record),
        check("gives the call's local time", saysTime(text, 11), text),
        check(
          "creates one task",
          created.length === 1,
          created.map((entry) => entry.title),
        ),
        check("assigns it to Dana", made?.assigneeActorEntityId === world.actors.dana),
        check(
          "names Lakeview",
          /lakeview/i.test(`${made?.title} ${made?.description}`),
          made?.title,
        ),
        check("sets it due the day before the call", made?.dueDate === day(1), made?.dueDate),
        check(
          "puts it in customer onboarding",
          made?.projectEntityId === world.projects.onboarding,
        ),
      ];
    },
  },
  {
    id: "new-attendee-to-contacts",
    area: "workflows",
    apps: ["calendar"],
    budget: 7,
    setup: async (world) => {
      await enable(world, "calendar");
      await seedCalendar(world);
    },
    steps: [
      {
        type: "message",
        text: "there's somebody on tomorrow's Brightline call that I don't think we have in Contacts. can you add whoever's missing, under Brightline",
      },
    ],
    async check(world, record) {
      const people = (await world.owner.contacts.listContacts()).map((entry) => entry.contact);
      const priti = people.find((entry) => /priti/i.test(entry.displayName));
      const detail = priti ? await world.owner.contacts.getContact(priti.entityId) : null;
      return [
        replied(record),
        check(
          "adds Priti Exampleguest and nobody else",
          !!priti && people.length === 6,
          people.map((entry) => entry.displayName),
        ),
        check(
          "stores her email address",
          !!detail?.identifiers.some(
            (entry) => entry.value === "priti.exampleguest@brightline.example",
          ),
          detail?.identifiers.map((entry) => entry.value),
        ),
        check(
          "puts her at Brightline",
          !!detail?.affiliations.some(
            (entry) => entry.company.entityId === world.accounts.brightline,
          ),
        ),
        check(
          "creates no second Brightline account",
          (await world.owner.companies.listCompanies()).length === 4,
        ),
      ];
    },
  },
];
