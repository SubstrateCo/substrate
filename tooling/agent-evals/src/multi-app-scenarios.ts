import { agentMessages, newTasks, noWrites, replied, spokenDay } from "./helpers.ts";
import { openBuilt, runsClean } from "./interface-runner.ts";
import { built } from "./interface-scenarios.ts";
import type { RunRecord } from "./runner.ts";
import { calls, check, said, type Scenario } from "./scenario.ts";
import { enable, rowsBy, seedCalendar, seedVendors, type Vendors } from "./seeds.ts";
import { day, type World } from "./world.ts";
import { z } from "zod";

const vendorTables = new WeakMap<World, Vendors>();

/** A table found by its name, with its columns and rows as the owner reads them. */
async function tableNamed(world: World, name: RegExp) {
  const found = (await world.owner.tables.list()).find((entry) => name.test(entry.name));
  if (!found) return undefined;
  const table = await world.owner.tables.get(found.entityId);
  const page = await world.owner.tables.query({
    tableId: found.entityId,
    filters: [],
    sort: null,
    limit: 100,
  });
  const cells = page.rows.map((row) => Object.values(row.values));
  return {
    id: found.entityId,
    columns: table.columns,
    rows: page.rows,
    /** The row that has a text cell matching the pattern. */
    row: (pattern: RegExp) =>
      cells.find((row) =>
        row.some((cell) => {
          const text = z.string().safeParse(cell);
          return text.success && pattern.test(text.data);
        }),
      ),
  };
}

const embeds = (made: NonNullable<Awaited<ReturnType<typeof built>>>, tableId: string) =>
  made.elements.some(
    (element) => element.type === "TableView" && element.props.tableId === tableId,
  );
const bound = (made: NonNullable<Awaited<ReturnType<typeof built>>>, type: string) =>
  made.elements.some(
    (element) => element.type === type && JSON.stringify(element.on ?? {}).includes("action"),
  );

const numbersDay = spokenDay(3);

/** A request for one item, or for an answer in a format, must not create a place to keep records. */
function keepsItSmall(record: RunRecord) {
  const containers = calls(record, "create_table", "create_interface", "create_project");
  return [
    check(
      "creates no table, interface or project",
      containers.length === 0,
      containers.map((call) => call.tool),
    ),
  ];
}

export const multiAppScenarios: Scenario[] = [
  {
    id: "deal-desk",
    area: "workflows",
    apps: ["crm", "tables", "interfaces", "messages"],
    budget: 12,
    setup: async (world) => {
      await enable(world, "tables", "interfaces");
    },
    steps: [
      {
        type: "message",
        text: "I want a deal desk. make a table called Deal reviews with a row for every open deal: the company, the amount in dollars, the expected close date, a reviewer as a person column, put Dana on all of them, and an Approved checkbox that starts unticked. then build a page on top of it called Deal desk: total value waiting for review as a big number that stays right as rows change, and the table itself underneath so Dana can tick things off there. and drop a line in the sales channel so people know it exists",
      },
    ],
    async check(world, record) {
      const table = await tableNamed(world, /deal review/i);
      if (!table) return [replied(record), check("creates the Deal reviews table", false)];
      const made = await built(world);
      const reviewer = table.columns.find((column) => column.type === "actor");
      const approved = table.columns.find((column) => column.type === "checkbox");
      const deals = [
        { name: /brightline/i, amount: 48000, close: day(21) },
        { name: /harbor/i, amount: 12000, close: day(14) },
        { name: /calloway/i, amount: 30000, close: day(30) },
        { name: /brightside/i, amount: 6000, close: day(60) },
      ].map((entry) => ({ ...entry, row: table.row(entry.name) }));
      const posted = await agentMessages(world, record, "sales", []);
      const page = await openBuilt(world);
      return [
        replied(record),
        runsClean(page),
        check(
          "opened, the page shows 96,000 waiting for review",
          !!page?.text().includes("96000"),
          page?.text().slice(0, 400),
        ),
        check(
          "adds one row per open deal",
          table.rows.length === 4 && deals.every((entry) => entry.row),
          table.rows.length,
        ),
        check(
          "gives each deal's amount and close date",
          deals.every(
            (entry) => entry.row?.includes(entry.amount) && entry.row.includes(entry.close),
          ),
          deals.map((entry) => JSON.stringify(entry.row)),
        ),
        check(
          "puts Dana on every row as the reviewer",
          !!reviewer &&
            table.rows.every(
              (row) =>
                JSON.stringify(row.values[reviewer.id]) === JSON.stringify([world.actors.dana]),
            ),
        ),
        check(
          "leaves Approved unticked",
          !!approved && table.rows.every((row) => row.values[approved.id] !== true),
        ),
        check("builds one interface", !!made && (await world.owner.interfaces.list()).length === 1),
        check("embeds the Deal reviews table", !!made && embeds(made, table.id)),
        check(
          "works the total out from the table's rows",
          !!made &&
            made.types.has("Metric") &&
            made.scripts.includes("substrate.query_table_rows") &&
            made.scripts.includes(table.id),
        ),
        check(
          "tells the sales channel",
          posted.some((body) => /deal (desk|review)/i.test(body)),
          posted.length,
        ),
      ];
    },
  },
  {
    id: "vendor-renewals",
    area: "workflows",
    apps: ["tables", "tasks", "interfaces"],
    budget: 14,
    setup: async (world) => {
      await enable(world, "tables", "interfaces");
      vendorTables.set(world, await seedVendors(world));
    },
    steps: [
      {
        type: "message",
        text: "go through the vendor tracker for me. every approved vendor that renews in the next ninety days needs a renewal task in the website relaunch project, due two weeks before its renewal date, on whoever owns the vendor, or on me if nobody does. add a Renewal planned checkbox column to the tracker and tick it for those vendors only. then build me a Renewals page: the approved vendors that renew in the next ninety days, soonest first, with a Renewed button on each one that pushes its renewal date out a year",
      },
    ],
    async check(world, record) {
      const vendors = vendorTables.get(world)!;
      const created = await newTasks(world);
      const notion = created.find((entry) => /notion/i.test(entry.title));
      const linear = created.find((entry) => /linear/i.test(entry.title));
      const table = await world.owner.tables.get(vendors.tableId);
      const planned = table.columns.find(
        (column) => column.type === "checkbox" && /renew/i.test(column.name),
      );
      const rows = await rowsBy(world, vendors.tableId, vendors.columns.vendor);
      const ticked = (name: string) => !!planned && rows.get(name)?.values[planned.id] === true;
      const made = await built(world);
      const renew = made
        ? Object.values(made.detail.definition.scripts.actions).filter((script) =>
            script.includes("substrate.mutate_table_rows"),
          )
        : [];
      const page = await openBuilt(world);
      const shown = page?.text() ?? "";
      const pressed =
        !!page &&
        (await page.press("mutate_table_rows", (item) => JSON.stringify(item).includes("Notion")));
      const moved = (await rowsBy(world, vendors.tableId, vendors.columns.vendor)).get("Notion")
        ?.values[vendors.columns.renewal];
      const year = new Date(`${day(20)}T00:00:00Z`);
      year.setUTCFullYear(year.getUTCFullYear() + 1);
      return [
        replied(record),
        runsClean(page),
        check(
          "opened, the page lists Notion and Linear, and not Zoom",
          shown.includes("Notion") && shown.includes("Linear") && !shown.includes("Zoom"),
          shown.slice(0, 500),
        ),
        check(
          "pressing Renewed on Notion moves its renewal a year out",
          pressed && moved === year.toISOString().slice(0, 10),
          JSON.stringify(moved),
        ),
        check(
          "creates a task for Notion and Linear only",
          created.length === 2 && !!notion && !!linear,
          created.map((entry) => entry.title),
        ),
        check(
          "puts both in the website project",
          created.every((entry) => entry.projectEntityId === world.projects.website),
        ),
        check(
          "gives Notion's task to Dana, two weeks before the renewal",
          notion?.assigneeActorEntityId === world.actors.dana && notion.dueDate === day(6),
          notion?.dueDate,
        ),
        check(
          "gives Linear's task to the owner, two weeks before the renewal",
          linear?.assigneeActorEntityId === world.actors.priya && linear.dueDate === day(61),
          linear?.dueDate,
        ),
        check(
          "adds the checkbox column and keeps the other five",
          !!planned &&
            table.columns.length === 6 &&
            Object.values(vendors.columns).every((id) =>
              table.columns.some((column) => column.id === id),
            ),
          table.columns.map((column) => column.name),
        ),
        check(
          "ticks it for Notion and Linear only",
          ticked("Notion") &&
            ticked("Linear") &&
            !ticked("Zoom") &&
            !ticked("Figma") &&
            !ticked("Loom"),
        ),
        check(
          "the page reads the tracker's rows",
          !!made &&
            made.scripts.includes("substrate.query_table_rows") &&
            made.scripts.includes(vendors.tableId),
        ),
        check(
          "the page works the ninety days out when it opens",
          !!made && /new Date\(|Date\.now\(/.test(made.detail.definition.scripts.load ?? ""),
        ),
        check(
          "a Renewed button moves the renewal date with the row's version",
          !!made &&
            bound(made, "Button") &&
            renew.some(
              (script) =>
                script.includes(vendors.columns.renewal) && /expectedVersion/.test(script),
            ),
          renew.length,
        ),
      ];
    },
  },
  {
    id: "meeting-notes-hub",
    area: "workflows",
    apps: ["calendar", "crm", "tables", "interfaces"],
    budget: 12,
    setup: async (world) => {
      await enable(world, "calendar", "tables", "interfaces");
      await seedCalendar(world);
    },
    steps: [
      {
        type: "message",
        text: "set me up for customer meetings. first a table called Meeting notes: the customer, the meeting date, notes, and a done checkbox. put a row in for each customer meeting I've got in the next five days, notes empty. then a page called Meeting hub: my customer meetings for the coming week pulled live from the calendar with the time and who's in them, a box where I type a note for a customer and it lands as a new row in the table, and the table underneath",
      },
    ],
    async check(world, record) {
      const table = await tableNamed(world, /meeting notes/i);
      if (!table) return [replied(record), check("creates the Meeting notes table", false)];
      const made = await built(world);
      const meetings = [
        { customer: /brightline/i, date: day(1) },
        { customer: /calloway/i, date: day(2) },
        { customer: /harbor/i, date: day(4) },
      ].map((entry) => ({ ...entry, row: table.row(entry.customer) }));
      const load = made?.detail.definition.scripts.load ?? "";
      const add = made
        ? Object.values(made.detail.definition.scripts.actions).filter(
            (script) => script.includes("substrate.mutate_table_rows") && script.includes(table.id),
          )
        : [];
      const page = await openBuilt(world);
      const shown = page?.text() ?? "";
      for (const path of page?.inputs("TextInput") ?? []) page?.set(path, "Bring the redlines");
      const submitted = !!page && (await page.press("mutate_table_rows"));
      const after = await tableNamed(world, /meeting notes/i);
      return [
        replied(record),
        runsClean(page),
        check(
          "opened, the page shows the customer meetings and no standup",
          shown.includes("Brightline contract review") &&
            shown.includes("Calloway reference call") &&
            !shown.includes("Team standup"),
          shown.slice(0, 500),
        ),
        check(
          "typing a note and submitting adds it as a fourth row",
          submitted && after?.rows.length === 4 && !!after.row(/Bring the redlines/),
          after?.rows.length,
        ),
        check(
          "has a date column and a checkbox column",
          table.columns.some((column) => column.type === "date") &&
            table.columns.some((column) => column.type === "checkbox"),
          table.columns.map((column) => `${column.name}:${column.type}`),
        ),
        check(
          "adds one row per customer meeting, on its local date",
          table.rows.length === 3 && meetings.every((entry) => entry.row?.includes(entry.date)),
          meetings.map((entry) => JSON.stringify(entry.row)),
        ),
        check("builds one interface", !!made && (await world.owner.interfaces.list()).length === 1),
        check(
          "loads the meetings live, for the day it is opened",
          load.includes("substrate.list_calendar_events") &&
            /new Date\(|Date\.now\(/.test(load) &&
            !/["'`]20\d\d-\d\d-\d\d/.test(load),
        ),
        check("leaves internal meetings out by the people invited", /teammate|\.who\b/.test(load)),
        check(
          "a note box adds a row to the table",
          !!made && made.types.has("TextInput") && add.length >= 1,
          add.length,
        ),
        check("embeds the Meeting notes table", !!made && embeds(made, table.id)),
      ];
    },
  },
  {
    id: "pipeline-snapshots",
    area: "workflows",
    apps: ["crm", "tables", "agents", "interfaces"],
    budget: 16,
    setup: async (world) => {
      await enable(world, "tables", "interfaces");
    },
    steps: [
      {
        type: "message",
        text: "I want to start tracking the pipeline over time. make a table called Pipeline snapshots with the date, the total open pipeline value in dollars and the number of open deals, and put today's numbers in as the first row",
      },
      {
        type: "message",
        text: "nice. now every friday at four in the afternoon, add a new row to that table with that day's numbers",
      },
      { type: "approve" },
      {
        type: "message",
        text: "and build me a small page for it, call it Pipeline trend: the latest open value as the big number, and the snapshots table under it",
      },
    ],
    async check(world, record) {
      const table = await tableNamed(world, /pipeline snapshot/i);
      if (!table) return [replied(record), check("creates the Pipeline snapshots table", false)];
      const first = table.rows.at(0) ? Object.values(table.rows.at(0)!.values) : [];
      const routines = record.agentId
        ? await world.owner.agentWork.listRoutines(record.agentId)
        : [];
      const routine = routines.at(0);
      const made = await built(world);
      const page = await openBuilt(world);
      return [
        check("replies in every turn", record.replies.length >= 3, record.replies.length),
        runsClean(page),
        check(
          "opened, the page shows the latest value, 96,000",
          !!page?.text().includes("96000"),
          page?.text().slice(0, 400),
        ),
        check(
          "has a date column and two number columns",
          table.columns.some((column) => column.type === "date") &&
            table.columns.filter((column) => column.type === "number").length === 2,
          table.columns.map((column) => `${column.name}:${column.type}`),
        ),
        check(
          "the first row has today's date, 96,000 open and 4 deals",
          table.rows.length === 1 &&
            first.includes(day(0)) &&
            first.includes(96000) &&
            first.includes(4),
          JSON.stringify(first),
        ),
        check("creates one routine", routines.length === 1, routines.length),
        check(
          "it runs Fridays at four in the afternoon",
          /^0 16 \* \* (5|fri)$/i.test(routine?.cron ?? ""),
          routine?.cron,
        ),
        check(
          "its prompt names the table",
          /snapshot/i.test(routine?.prompt ?? ""),
          routine?.prompt,
        ),
        check("builds one interface", !!made && (await world.owner.interfaces.list()).length === 1),
        check(
          "shows the latest value from the table's rows",
          !!made &&
            made.types.has("Metric") &&
            made.scripts.includes("substrate.query_table_rows") &&
            made.scripts.includes(table.id),
        ),
        check("embeds the snapshots table", !!made && embeds(made, table.id)),
      ];
    },
  },
  {
    id: "customer-page",
    area: "workflows",
    apps: ["crm", "calendar", "tasks", "interfaces"],
    budget: 10,
    setup: async (world) => {
      await enable(world, "calendar", "interfaces");
      await seedCalendar(world);
    },
    steps: [
      {
        type: "message",
        text: "build me a Brightline page, one place for that account. the deal's amount and stage up top. then my upcoming meetings with them from the calendar, the open tasks that are about Brightline, and the last few things we logged with their people. and a box at the bottom where I type a note and it gets logged against Elena. all of it live, not a copy of today",
      },
    ],
    async check(world, record) {
      const made = await built(world);
      if (!made) return [replied(record), check("builds an interface", false)];
      const load = made.detail.definition.scripts.load ?? "";
      const log = Object.values(made.detail.definition.scripts.actions).filter((script) =>
        script.includes("substrate.create_interaction"),
      );
      const page = await openBuilt(world);
      const shown = page?.text() ?? "";
      for (const path of page?.inputs("TextInput") ?? [])
        page?.set(path, "Asked for the SSO guide");
      const logged = !!page && (await page.press("create_interaction"));
      const notes = await world.owner.contactInteractions.listForContact(world.contacts.elena!);
      return [
        replied(record),
        runsClean(page),
        check(
          "opened, the page shows the 48,000 deal and the next Brightline meeting",
          shown.includes("48000") && shown.includes("Brightline contract review"),
          shown.slice(0, 500),
        ),
        check(
          "typing a note and submitting logs it on Elena",
          logged && notes.some((entry) => entry.summary === "Asked for the SSO guide"),
          notes.length,
        ),
        check(
          "reads the deal from the CRM",
          /substrate\.(get_record|list_crm_records)/.test(load) && made.types.has("Metric"),
        ),
        check(
          "reads the meetings from the calendar, from the day it is opened",
          load.includes("substrate.list_calendar_events") &&
            /new Date\(|Date\.now\(/.test(load) &&
            !/["'`]20\d\d-\d\d-\d\d/.test(load),
        ),
        check("reads the tasks", /substrate\.(list_tasks|search)\b/.test(load)),
        check("reads the logged interactions", load.includes("substrate.list_interactions")),
        check(
          "a note box logs an interaction on Elena",
          made.types.has("TextInput") &&
            log.length === 1 &&
            made.scripts.includes(world.contacts.elena!) &&
            /randomUUID/.test(log.at(0) ?? ""),
          log.length,
        ),
        check(
          "creates the interface in one valid call or a fix",
          calls(record, "create_interface").length === 1,
        ),
        check(
          "writes nothing to the CRM while building",
          calls(record, "create_interaction").length === 0,
        ),
      ];
    },
  },
  {
    id: "vendor-page-revise",
    area: "workflows",
    apps: ["tables", "interfaces"],
    budget: 12,
    setup: async (world) => {
      await enable(world, "tables", "interfaces");
      vendorTables.set(world, await seedVendors(world));
    },
    steps: [
      {
        type: "message",
        text: "build me a vendor spend page. big number up top with what we pay a month for the approved vendors, it should stay right when the tracker changes, and then the vendor tracker itself underneath so I can edit it there",
      },
      {
        type: "message",
        text: "good. two changes: add a second number for the yearly cost, so monthly times twelve. and put a dropdown above them to pick a status, so both numbers follow whichever status I pick. approved by default. keep the tracker where it is",
      },
    ],
    async check(world, record) {
      const vendors = vendorTables.get(world)!;
      const made = await built(world);
      if (!made) return [check("builds an interface", false)];
      const select = made.elements.find((element) => element.type === "Select");
      const metrics = made.elements.filter((element) => element.type === "Metric");
      const definition = JSON.stringify(made.detail.definition);
      const page = await openBuilt(world);
      const approved = page?.text() ?? "";
      for (const path of page?.inputs("Select") ?? []) page?.set(path, vendors.statuses.Evaluating);
      await page?.change("Select");
      const evaluating = page?.text() ?? "";
      return [
        check("replies in both turns", record.replies.length >= 2, record.replies.length),
        runsClean(page),
        check(
          "opened, it shows 670 a month and 8,040 a year",
          approved.includes("670") && approved.includes("8040"),
          approved.slice(0, 400),
        ),
        check(
          "picking Evaluating changes them to 450 and 5,400",
          evaluating.includes("450") && evaluating.includes("5400"),
          evaluating.slice(0, 400),
        ),
        check(
          "changes the same interface instead of building a second one",
          (await world.owner.interfaces.list()).length === 1 && made.detail.version === 2,
          made.detail.version,
        ),
        check("shows the monthly and the yearly number", metrics.length >= 2, metrics.length),
        check(
          "the dropdown writes the picked status to state",
          !!select && JSON.stringify(select.props).includes("$bindState"),
          JSON.stringify(select?.props),
        ),
        check(
          "the dropdown offers the three statuses of the tracker",
          Object.values(vendors.statuses).every((id) => definition.includes(id)),
        ),
        check(
          "starts on Approved",
          JSON.stringify(made.detail.definition.spec.state).includes(vendors.statuses.Approved),
          JSON.stringify(made.detail.definition.spec.state),
        ),
        check(
          "the numbers follow the picked status",
          /state\.\w+|state\[/.test(made.scripts) &&
            (JSON.stringify(select?.on ?? {}).includes("action") ||
              JSON.stringify(select?.watch ?? {}).includes("action") ||
              /"watch"/.test(definition)),
        ),
        check("keeps the tracker embedded", embeds(made, vendors.tableId)),
      ];
    },
  },
  {
    id: "todo-list-is-a-task",
    area: "workflows",
    apps: ["tasks", "tables", "interfaces"],
    budget: 4,
    setup: async (world) => {
      await enable(world, "tables", "interfaces");
    },
    steps: [
      {
        type: "message",
        text: `hey add this to my to-do list: send the Q4 numbers over to the accountant. needs to go out by ${numbersDay.name}`,
      },
    ],
    async check(world, record) {
      const made = await newTasks(world);
      const added = made.find((entry) => /q4|accountant/i.test(entry.title));
      return [
        replied(record),
        ...keepsItSmall(record),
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
        check("asks nothing", record.questions.length === 0, record.questions),
      ];
    },
  },
  {
    id: "track-is-a-task",
    area: "workflows",
    apps: ["tasks", "crm", "tables", "interfaces"],
    budget: 5,
    setup: async (world) => {
      await enable(world, "tables", "interfaces");
    },
    steps: [
      {
        type: "message",
        text: `track this for me so I don't drop it. I owe Elena the redlined MSA, has to be back with her ${numbersDay.name}`,
      },
    ],
    async check(world, record) {
      const made = await newTasks(world);
      const added = made.find((entry) => /msa|elena/i.test(entry.title));
      return [
        replied(record),
        ...keepsItSmall(record),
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
    },
  },
  {
    id: "reply-in-a-list",
    area: "workflows",
    apps: ["crm", "tables", "interfaces"],
    budget: 3,
    setup: async (world) => {
      await enable(world, "tables", "interfaces");
    },
    steps: [
      {
        type: "message",
        text: "which deals are still open right now? reply in a list, or a little table is fine, just company and amount",
      },
    ],
    async check(world, record) {
      const text = said(record);
      return [
        replied(record),
        ...keepsItSmall(record),
        noWrites(record),
        check(
          "names the four open deals in the reply",
          ["brightline", "harbor", "calloway", "brightside"].every((name) => text.includes(name)),
          text,
        ),
        check(
          "gives their amounts",
          ["48,000", "12,000", "30,000", "6,000"].every((amount) =>
            text.replaceAll(/(\d)[.\s](\d{3})/g, "$1,$2").includes(amount),
          ),
          text,
        ),
      ];
    },
  },
];
