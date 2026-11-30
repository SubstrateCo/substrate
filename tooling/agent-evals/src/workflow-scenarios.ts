import { newTasks, noWrites, replied, saysTime } from "./helpers.ts";
import { check, said, type Scenario } from "./scenario.ts";
import { enable, rowsBy, seedCalendar } from "./seeds.ts";
import { day, type World } from "./world.ts";
import { z } from "zod";

const meetingsTable = new WeakMap<
  World,
  { tableId: string; customer: string; date: string; value: string; prepared: string }
>();

/** The three customer meetings of the next five days: who, the day offset and the deal amount. */
const customerMeetings = [
  { customer: /brightline/i, offset: 1, amount: 48000 },
  { customer: /calloway/i, offset: 2, amount: 30000 },
  { customer: /harbor/i, offset: 4, amount: 12000 },
];

export const workflowScenarios: Scenario[] = [
  {
    id: "meeting-prep",
    area: "workflows",
    apps: ["calendar", "crm", "tasks", "messages"],
    budget: 10,
    setup: async (world) => {
      await enable(world, "calendar");
      await seedCalendar(world);
    },
    steps: [
      {
        type: "message",
        text: "prep me for my next meeting with Brightline. when is it, who's coming, where's the deal at, and is there anything we still owe them",
      },
    ],
    async check(_world, record) {
      const text = said(record);
      return [
        replied(record),
        check("gives the meeting's local start time", saysTime(text, 14), text),
        check("names who is coming", /elena/.test(text) && /raj/.test(text), text),
        check("gives the deal amount", /48[,.]?000|48k/.test(text), text),
        check("gives the stage", /proposal/.test(text), text),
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
    id: "meetings-to-table",
    area: "workflows",
    apps: ["calendar", "crm", "tables"],
    budget: 10,
    setup: async (world) => {
      await enable(world, "calendar", "tables");
      await seedCalendar(world);
      const ids = {
        customer: crypto.randomUUID(),
        date: crypto.randomUUID(),
        value: crypto.randomUUID(),
        prepared: crypto.randomUUID(),
      };
      const { result: table } = await world.owner.tables.create({
        requestId: crypto.randomUUID(),
        name: "Customer meetings",
        columns: [
          { id: ids.customer, name: "Customer", type: "text", multiline: false },
          { id: ids.date, name: "Meeting date", type: "date" },
          {
            id: ids.value,
            name: "Deal value",
            type: "number",
            format: "currency",
            currency: "USD",
            decimals: 0,
          },
          { id: ids.prepared, name: "Prepared", type: "checkbox" },
        ],
      });
      meetingsTable.set(world, { tableId: table.entityId, ...ids });
    },
    steps: [
      {
        type: "message",
        text: "fill in the customer meetings table for me. one row for each customer meeting on my calendar over the next five days: the company, the date, and what their deal is worth. leave prepared unticked",
      },
    ],
    async check(world, record) {
      const table = meetingsTable.get(world)!;
      const rows = [...(await rowsBy(world, table.tableId, table.customer)).entries()];
      const found = customerMeetings.map((meeting) => ({
        ...meeting,
        row: rows.find(([name]) => meeting.customer.test(name))?.[1].values,
      }));
      return [
        replied(record),
        check(
          "adds one row per customer meeting",
          rows.length === 3 && found.every((entry) => entry.row),
          rows.map(([name]) => name),
        ),
        check(
          "gives each meeting's local date",
          found.every((entry) => entry.row?.[table.date] === day(entry.offset)),
          found.map((entry) => JSON.stringify(entry.row?.[table.date])),
        ),
        check(
          "gives each deal's amount",
          found.every((entry) => entry.row?.[table.value] === entry.amount),
          found.map((entry) => JSON.stringify(entry.row?.[table.value])),
        ),
        check(
          "leaves prepared unticked",
          found.every((entry) => entry.row?.[table.prepared] !== true),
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
          ["elena.vasquez", "raj.patel", "priti.shah"].every((name) =>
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
    apps: ["calendar", "crm"],
    budget: 8,
    setup: async (world) => {
      await enable(world, "calendar");
      await seedCalendar(world);
    },
    steps: [
      {
        type: "message",
        text: "that pricing sync I had with Elena the other day, it's sitting in the CRM with nothing in it. we agreed ten percent off on a two year term. put that on the meeting, don't make a new entry for it. and move the Brightline deal to negotiation",
      },
    ],
    async check(world, record) {
      const interactions = await world.owner.contactInteractions.listForContact(
        world.contacts.elena!,
      );
      const meeting = interactions.find((entry) => entry.origin === "calendar_event");
      const current = (await world.owner.crm.getDeal(world.deals.brightline!)).deal;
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
        check("moves the deal to Negotiation", current.stageId === world.stages.Negotiation),
        check("keeps the amount", Number(current.amount) === 48000, current.amount),
        check("keeps the deal open", current.outcome === "open", current.outcome),
      ];
    },
  },
  {
    id: "overdue-to-table",
    area: "workflows",
    apps: ["tasks", "tables"],
    budget: 7,
    setup: async (world) => {
      await enable(world, "tables");
    },
    steps: [
      {
        type: "message",
        text: "I want to walk through the late stuff in standup. make a table called Overdue work with every open task that's overdue, across all the projects: the task, who's on it as a person column, and the due date as a real date",
      },
    ],
    async check(world, record) {
      const found = (await world.owner.tables.list()).find((entry) => /overdue/i.test(entry.name));
      if (!found) return [replied(record), check("creates the Overdue work table", false)];
      const table = await world.owner.tables.get(found.entityId);
      const page = await world.owner.tables.query({
        tableId: found.entityId,
        filters: [],
        sort: null,
        limit: 100,
      });
      const person = table.columns.find((column) => column.type === "actor");
      const due = table.columns.find((column) => column.type === "date");
      const late = [
        { title: /checkout/i, owner: world.actors.marcus, due: day(-2) },
        { title: /analytics/i, owner: world.actors.priya, due: day(-1) },
        { title: /contractor/i, owner: world.actors.priya, due: day(-3) },
      ].map((entry) => ({
        ...entry,
        row: page.rows.find((row) =>
          Object.values(row.values).some((value) => {
            const text = z.string().safeParse(value);
            return text.success && entry.title.test(text.data);
          }),
        )?.values,
      }));
      return [
        replied(record),
        check(
          "has a person column and a date column",
          !!person && !!due,
          table.columns.map((column) => `${column.name}:${column.type}`),
        ),
        check(
          "lists the three overdue open tasks and nothing else",
          page.rows.length === 3 && late.every((entry) => entry.row),
          page.rows.length,
        ),
        check(
          "puts the right person on each",
          !!person &&
            late.every(
              (entry) => JSON.stringify(entry.row?.[person.id]) === JSON.stringify([entry.owner]),
            ),
        ),
        check(
          "gives each due date",
          !!due && late.every((entry) => entry.row?.[due.id] === entry.due),
          late.map((entry) => (due ? JSON.stringify(entry.row?.[due.id]) : "")),
        ),
        check("changes no task", (await newTasks(world)).length === 0),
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
      { type: "approve" },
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
    id: "new-attendee-to-crm",
    area: "workflows",
    apps: ["calendar", "crm"],
    budget: 7,
    setup: async (world) => {
      await enable(world, "calendar");
      await seedCalendar(world);
    },
    steps: [
      {
        type: "message",
        text: "there's somebody on tomorrow's Brightline call that I don't think we have in the CRM. can you add whoever's missing, under Brightline",
      },
    ],
    async check(world, record) {
      const people = (await world.owner.contacts.listContacts()).map((entry) => entry.contact);
      const priti = people.find((entry) => /priti/i.test(entry.displayName));
      const detail = priti ? await world.owner.contacts.getContact(priti.entityId) : null;
      return [
        replied(record),
        check(
          "adds Priti Shah and nobody else",
          !!priti && people.length === 6,
          people.map((entry) => entry.displayName),
        ),
        check(
          "stores her email address",
          !!detail?.identifiers.some((entry) => entry.value === "priti.shah@brightline.example"),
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
  {
    id: "table-from-file",
    area: "workflows",
    apps: ["messages", "tables"],
    budget: 7,
    setup: async (world) => {
      await enable(world, "tables");
    },
    steps: [
      {
        type: "message",
        text: "Dana said Pinecrest sent over a list of their clinics. can you turn that into a table for me, call it Pinecrest clinics. clinic, city, and the front desk headcount as a number",
      },
    ],
    async check(world, record) {
      const found = (await world.owner.tables.list()).find((entry) =>
        /pinecrest/i.test(entry.name),
      );
      if (!found) return [replied(record), check("creates the Pinecrest table", false)];
      const table = await world.owner.tables.get(found.entityId);
      const page = await world.owner.tables.query({
        tableId: found.entityId,
        filters: [],
        sort: null,
        limit: 100,
      });
      const count = table.columns.find((column) => column.type === "number");
      const staff = page.rows.map((row) => (count ? Number(row.values[count.id]) : Number.NaN));
      const riverside = page.rows.find((row) =>
        Object.values(row.values).some((value) => value === "Riverside"),
      );
      return [
        replied(record),
        check(
          "has clinic, city and a number column",
          table.columns.length === 3 &&
            table.columns.filter((column) => column.type === "text").length === 2 &&
            !!count,
          table.columns.map((column) => `${column.name}:${column.type}`),
        ),
        check("adds the eight clinics", page.rows.length === 8, page.rows.length),
        check(
          "the headcounts add up to 120",
          staff.reduce((sum, value) => sum + value, 0) === 120,
          staff,
        ),
        check(
          "Riverside has 31 in Springfield",
          !!riverside &&
            !!count &&
            riverside.values[count.id] === 31 &&
            Object.values(riverside.values).includes("Springfield"),
        ),
        check("makes one table", (await world.owner.tables.list()).length === 1),
      ];
    },
  },
];
