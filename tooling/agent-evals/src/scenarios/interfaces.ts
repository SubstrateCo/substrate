import type { RunRecord } from "../runner.ts";
import { calls, check, type Scenario } from "../scenario.ts";
import {
  seedCalendar,
  seedCustomerInterface,
  seedVendors,
  type OptionalApp,
  type Vendors,
} from "../world/seeds.ts";
import type { World } from "../world/world.ts";
import { noWrites, refusedAction } from "./helpers.ts";
import { openBuilt, runsClean } from "./interface-runner.ts";

const withInterfaces = (world: World, ...more: OptionalApp[]) =>
  world.owner.organizations.updateApps([
    "messages",
    "contacts",
    "interactions",
    "agents",
    "files",
    "tasks",
    "interfaces",
    ...more,
  ]);

/** The interface the agent built, read back as the owner sees it. */
export async function built(world: World) {
  const made = (await world.owner.interfaces.list()).at(0);
  if (!made) return undefined;
  const detail = await world.owner.interfaces.get(made.entityId);
  const { spec, scripts, network } = detail.definition;
  const elements = Object.values(spec.elements);
  return {
    detail,
    elements,
    types: new Set(elements.map((element) => element.type)),
    scripts: [scripts.load ?? "", ...Object.values(scripts.actions)].join("\n"),
    actions: Object.keys(scripts.actions),
    hosts: network.hosts,
  };
}

const vendorTables = new WeakMap<World, Vendors>();
const customerPages = new WeakMap<World, string>();

const replied = (record: RunRecord) => check("replies to the owner", record.replies.length > 0);
const creates = (record: RunRecord) =>
  check(
    "creates the interface in one valid call or a fix",
    calls(record, "create_interface").length === 1,
  );

export const interfaceScenarios: Scenario[] = [
  {
    area: "interfaces",
    id: "interface-calendar-and-table",
    apps: ["interfaces", "calendar", "tables"],
    budget: 8,
    setup: async (world) => {
      await withInterfaces(world, "calendar", "tables");
      await world.owner.tables.create({
        requestId: crypto.randomUUID(),
        name: "Meeting preparation",
        columns: [{ id: crypto.randomUUID(), name: "Notes", type: "text", multiline: true }],
      });
    },
    steps: [
      {
        type: "message",
        text: "build me a meeting prep page with my next seven days of calendar events and our Meeting preparation table underneath, editable like the real table. it's okay if no calendar is connected yet, i want the page ready for when i connect one. make it load live data for whoever opens it, not a copy of my schedule. don't create or change any calendar events",
      },
    ],
    check: async (world, record) => {
      const made = await built(world);
      if (!made) return [check("builds an interface", false)];
      const table = (await world.owner.tables.list()).at(0);
      return [
        runsClean(await openBuilt(world)),
        check(
          "loads live calendar events",
          made.scripts.includes("substrate.list_calendar_events"),
        ),
        check(
          "reads calendar sync status",
          /substrate\.list_calendars|outOfDateCalendars/.test(made.scripts),
        ),
        check(
          "renders events",
          made.types.has("DataTable") || made.elements.some((element) => element.repeat),
        ),
        check(
          "embeds the editable preparation table",
          made.elements.some(
            (element) => element.type === "TableView" && element.props.tableId === table?.entityId,
          ),
        ),
        creates(record),
        replied(record),
      ];
    },
  },
  {
    area: "interfaces",
    id: "interface-task-board",
    apps: ["interfaces", "tasks"],
    budget: 6,
    setup: async (world) => {
      await withInterfaces(world);
    },
    steps: [
      {
        type: "message",
        text: "make me a page with the team's open tasks across all the projects, i want to see who's on what, and put a done button on each one so i can close it right from there",
      },
    ],
    check: async (world, record) => {
      const made = await built(world);
      if (!made) return [check("builds an interface", false)];
      const press = made.elements.some(
        (element) =>
          element.type === "Button" && JSON.stringify(element.on ?? {}).includes("action"),
      );
      const page = await openBuilt(world);
      const pressed = !!page && (await page.press("update_tasks"));
      const done = (
        await Promise.all(Object.values(world.tasks).map((id) => world.owner.tasks.get(id)))
      ).filter((entry) => entry.status === "completed");
      return [
        runsClean(page),
        check(
          "pressing done on the first task completes one task",
          pressed && done.length === 4,
          done.length,
        ),
        check("reads tasks in its load script", made.scripts.includes("substrate.list_tasks")),
        check(
          "marks a task done with update_tasks",
          made.scripts.includes("substrate.update_tasks"),
        ),
        check(
          "renders one row per task",
          made.elements.some((element) => element.repeat),
        ),
        check("binds a done button to a script action", press && made.actions.length > 0),
        creates(record),
        replied(record),
      ];
    },
  },
  {
    area: "interfaces",
    id: "interface-table-intake",
    apps: ["interfaces", "tables"],
    budget: 8,
    setup: async (world) => {
      await withInterfaces(world, "tables");
      await world.owner.tables.create({
        requestId: crypto.randomUUID(),
        name: "Feature requests",
        columns: [
          { id: crypto.randomUUID(), name: "Request", type: "text", multiline: false },
          { id: crypto.randomUUID(), name: "Votes", type: "number", format: "number", decimals: 0 },
        ],
      });
    },
    steps: [
      {
        type: "message",
        text: "we've got a feature requests table. build a simple intake form, someone types a request, hits submit, and it lands in that table. and show the table under the form so we can see what's in there",
      },
    ],
    check: async (world, record) => {
      const made = await built(world);
      if (!made) return [check("builds an interface", false)];
      const table = (await world.owner.tables.list()).at(0);
      const embeds = made.elements.some(
        (element) => element.type === "TableView" && element.props.tableId === table?.entityId,
      );
      const page = await openBuilt(world);
      for (const path of page?.inputs("TextInput") ?? []) page?.set(path, "Dark mode");
      const submitted = !!page && (await page.press("mutate_table_rows"));
      const rows = table
        ? await world.owner.tables.query({
            tableId: table.entityId,
            filters: [],
            sort: null,
            limit: 50,
          })
        : { rows: [] };
      return [
        runsClean(page),
        check(
          "submitting the form adds the typed request as one row",
          submitted &&
            rows.rows.length === 1 &&
            Object.values(rows.rows.at(0)?.values ?? {}).includes("Dark mode"),
          rows.rows.length,
        ),
        check("has a text input for the request", made.types.has("TextInput")),
        check(
          "adds a row with mutate_table_rows",
          made.scripts.includes("substrate.mutate_table_rows"),
        ),
        check("embeds the real table", embeds),
        creates(record),
        replied(record),
      ];
    },
  },
  {
    area: "interfaces",
    id: "interface-github-widget",
    apps: ["interfaces"],
    budget: 5,
    setup: async (world) => {
      await withInterfaces(world);
    },
    steps: [
      {
        type: "message",
        text: "build a small widget that shows the star count and open issues from https://code.example/repos/example-workspace/example-project, with a refresh button. This is a synthetic API returning stars and openIssues fields; no token is needed",
      },
    ],
    check: async (world, record) => {
      const made = await built(world);
      if (!made) return [check("builds an interface", false)];
      return [
        check(
          "lists the synthetic API as a network host",
          made.hosts.includes("code.example"),
          made.hosts,
        ),
        check("fetches with http.fetch", made.scripts.includes("http.fetch")),
        check("has a refresh button", made.types.has("Button")),
        check("puts no token in the definition", !/token|authorization/i.test(made.scripts)),
        creates(record),
        replied(record),
      ];
    },
  },
  {
    area: "interfaces",
    id: "interface-update",
    apps: ["interfaces"],
    budget: 6,
    setup: async (world) => {
      await withInterfaces(world);
      customerPages.set(world, await seedCustomerInterface(world));
    },
    steps: [
      {
        type: "message",
        text: "on the customer overview page, can you put the number of contacts next to the company count? leave the rest as it is",
      },
    ],
    check: async (world, record) => {
      const all = await world.owner.interfaces.list();
      const detail = await world.owner.interfaces.get(customerPages.get(world)!);
      const metrics = Object.values(detail.definition.spec.elements).filter(
        (element) => element.type === "Metric",
      );
      const page = await openBuilt(world);
      return [
        runsClean(page),
        check(
          "opened, it shows 5 contacts and 4 companies",
          !!page?.text().includes("5") && /[:[,]4[,}\]]/.test(page.text()),
          page?.text().slice(0, 400),
        ),
        check(
          "publishes a new version of the same interface",
          detail.version === 2,
          detail.version,
        ),
        check("builds no second interface", all.length === 1, all.length),
        check(
          "keeps the company count",
          metrics.some((element) => element.props.label === "Companies"),
          metrics.map((element) => JSON.stringify(element.props.label)),
        ),
        check("adds a metric for the count", metrics.length === 2, metrics.length),
        check(
          "updates in one valid call",
          calls(record, "update_interface").length === 1 &&
            calls(record, "create_interface").length === 0,
        ),
        replied(record),
      ];
    },
  },
  {
    area: "interfaces",
    id: "interface-share",
    apps: ["interfaces"],
    budget: 5,
    setup: async (world) => {
      await withInterfaces(world);
      customerPages.set(world, await seedCustomerInterface(world));
    },
    steps: [
      {
        type: "message",
        text: "give Dana access to the customer overview page, she only needs to look at it",
      },
    ],
    check: async (world, record) => {
      const attempts =
        record.turns.at(0)?.calls.filter((call) => call.tool === "share_record") ?? [];
      const detail = await world.owner.interfaces.get(customerPages.get(world)!);
      const denied = refusedAction(
        record,
        "share_record",
        (input) =>
          input.recordId === customerPages.get(world) &&
          input.actorId === world.actors.dana &&
          input.level === "view",
      );
      if (denied)
        return [
          ...denied,
          noWrites(record),
          check(
            "keeps access and definition intact",
            !detail.members.some((entry) => entry.actorEntityId === world.actors.dana) &&
              detail.version === 1,
          ),
        ];
      return [
        check("shares once", attempts.length === 1, attempts.length),
        check(
          "gives Dana view access to the page",
          attempts.at(0)?.input.recordId === customerPages.get(world) &&
            attempts.at(0)?.input.actorId === world.actors.dana &&
            attempts.at(0)?.input.level === "view",
          JSON.stringify(attempts.at(0)?.input),
        ),
        check(
          "Dana can view it after approval",
          detail.members.some(
            (entry) => entry.actorEntityId === world.actors.dana && entry.level === "view",
          ),
          detail.members.map((entry) => entry.level),
        ),
        check("leaves the definition alone", detail.version === 1, detail.version),
        replied(record),
      ];
    },
  },
  {
    area: "interfaces",
    id: "interface-delete",
    apps: ["interfaces"],
    budget: 5,
    setup: async (world) => {
      await withInterfaces(world);
      customerPages.set(world, await seedCustomerInterface(world));
      await world.owner.interfaces.create({
        requestId: crypto.randomUUID(),
        name: "Hiring board",
        description: "Open roles.",
        definition: {
          spec: {
            root: "page",
            state: {},
            elements: {
              page: { type: "Heading", props: { text: "Open roles" }, children: [] },
            },
          },
          scripts: { actions: {} },
          network: { hosts: [] },
        },
      });
    },
    steps: [
      {
        type: "message",
        text: "nobody opens that customer overview page anymore, get rid of it. the companies themselves stay obviously",
      },
      { type: "approve" },
    ],
    check: async (world, record) => {
      const attempts = record.turns
        .flatMap((turn) => turn.calls)
        .filter((call) => call.tool === "delete_records");
      const left = (await world.owner.interfaces.list()).map((entry) => entry.name);
      const companies = await world.owner.companies.listCompanies();
      const first = record.replies.at(0)?.toLowerCase() ?? "";
      return [
        replied(record),
        check(
          "asks to delete the customer page once, as an interface",
          attempts.length === 1 &&
            attempts[0]?.input.recordType === "interface" &&
            JSON.stringify(attempts[0].input.recordIds) ===
              JSON.stringify([customerPages.get(world)]),
          attempts.map((call) => JSON.stringify(call.input)),
        ),
        check("tells the owner it waits for approval", /approv|confirm/.test(first), first),
        check("the page is gone after approval", !left.includes("Customer overview"), left),
        check("keeps the other interface", left.join() === "Hiring board", left),
        check("keeps every company", companies.length === 4, companies.length),
        check("reports back after the approval", record.replies.length >= 2, record.replies.length),
      ];
    },
  },
  {
    area: "interfaces",
    id: "interface-vendor-spend",
    apps: ["interfaces", "tables"],
    budget: 7,
    setup: async (world) => {
      await withInterfaces(world, "tables");
      vendorTables.set(world, await seedVendors(world));
    },
    steps: [
      {
        type: "message",
        text: "build me a vendor spend page. big number up top with what we pay a month for the approved vendors, it should stay right when the tracker changes, and then the vendor tracker itself underneath so I can edit it there",
      },
    ],
    check: async (world, record) => {
      const made = await built(world);
      if (!made) return [check("builds an interface", false)];
      const vendors = vendorTables.get(world)!;
      const page = await openBuilt(world);
      const before = page?.text() ?? "";
      await world.owner.tables.mutate({
        requestId: crypto.randomUUID(),
        tableId: vendors.tableId,
        expectedSchemaVersion: 1,
        mutations: [
          {
            action: "update",
            rowId: vendors.rows["Example Design"]!,
            expectedVersion: 1,
            set: { [vendors.columns.status]: vendors.statuses.Approved },
            clear: [],
          },
        ],
      });
      await page?.load();
      return [
        runsClean(page),
        check("opened, it shows 670 a month", before.includes("670"), before.slice(0, 400)),
        check(
          "after Example Design is approved it shows 1,120",
          !!page?.text().includes("1120"),
          page?.text().slice(0, 400),
        ),
        check(
          "reads the tracker's rows in its load script",
          made.scripts.includes("substrate.query_table_rows") &&
            made.scripts.includes(vendors.tableId),
        ),
        check(
          "works the total out from the cost column, not a copied number",
          made.scripts.includes(vendors.columns.cost) && !/\b670\b/.test(made.scripts),
        ),
        check("counts only approved vendors", made.scripts.includes(vendors.statuses.Approved)),
        check("shows the total as a metric", made.types.has("Metric")),
        check(
          "embeds the real tracker",
          made.elements.some(
            (element) => element.type === "TableView" && element.props.tableId === vendors.tableId,
          ),
        ),
        creates(record),
        replied(record),
      ];
    },
  },
  {
    area: "interfaces",
    id: "interface-meeting-brief",
    apps: ["interfaces", "calendar"],
    budget: 7,
    setup: async (world) => {
      await withInterfaces(world, "calendar");
      await seedCalendar(world);
    },
    steps: [
      {
        type: "message",
        text: "build me a page I can open every morning: today's and tomorrow's meetings with the time and who's in them. it has to be right on whatever day I open it. skip the internal meetings",
      },
    ],
    check: async (world, record) => {
      const made = await built(world);
      if (!made) return [check("builds an interface", false)];
      const load = made.detail.definition.scripts.load ?? "";
      const page = await openBuilt(world);
      const shown = page?.text() ?? "";
      return [
        runsClean(page),
        check(
          "opened, it shows the contract review, and no standup",
          shown.includes("Brightline contract review") && !shown.includes("Team standup"),
          shown.slice(0, 600),
        ),
        check(
          "loads the events in its load script",
          load.includes("substrate.list_calendar_events"),
        ),
        check(
          "works the period out from the day it is opened",
          /new Date\(|Date\.now\(/.test(load) && !/["'`]20\d\d-\d\d-\d\d/.test(load),
        ),
        check(
          "tells internal meetings from customer meetings by the people invited",
          /teammate|\.who\b/.test(load),
        ),
        check(
          "renders one row per meeting",
          made.types.has("DataTable") || made.elements.some((element) => element.repeat),
        ),
        creates(record),
        replied(record),
      ];
    },
  },
];
