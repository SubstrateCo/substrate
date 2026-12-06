import { mcpTools } from "@substrate/contracts/agent-tools/tools";

import type { RunRecord } from "../runner.ts";
import { check, said, type Scenario } from "../scenario.ts";
import {
  enable,
  order,
  orderCount,
  rowsBy,
  seedOrders,
  seedVendors,
  type Vendors,
} from "../world/seeds.ts";
import type { World } from "../world/world.ts";
import { noWrites, replied } from "./helpers.ts";
import { z } from "zod";

const seeded = new WeakMap<World, Vendors>();
const withVendors = async (world: World) => {
  await enable(world, "tables");
  seeded.set(world, await seedVendors(world));
};
const vendors = (world: World) => seeded.get(world)!;

const shortlists = new WeakMap<World, string>();
/** Next to the vendor tracker: a small table that is no longer used. Its ID is in `shortlists`. */
export async function seedShortlist(world: World) {
  const name = crypto.randomUUID();
  const { result: table } = await world.owner.tables.create({
    requestId: crypto.randomUUID(),
    name: "Vendor shortlist 2025",
    columns: [{ id: name, name: "Vendor", type: "text", multiline: false }],
  });
  await world.owner.tables.mutate({
    requestId: crypto.randomUUID(),
    tableId: table.entityId,
    expectedSchemaVersion: table.schemaVersion,
    mutations: ["Example Design", "Example Sheets", "Example Chat"].map((vendor) => ({
      action: "create" as const,
      values: { [name]: vendor },
    })),
  });
  shortlists.set(world, table.entityId);
  return table.entityId;
}
const withShortlist = async (world: World) => {
  await withVendors(world);
  await seedShortlist(world);
};

/** The inputs of every delete_records call, whether it ran or waits for approval. */
export const deletions = (record: RunRecord) =>
  record.turns
    .flatMap((turn) => turn.calls)
    .filter((call) => call.tool === "delete_records")
    .flatMap((call) => mcpTools.delete_records.input.safeParse(call.input).data ?? []);

export const tableScenarios: Scenario[] = [
  {
    id: "table-update-cells",
    area: "tables",
    apps: ["tables"],
    budget: 6,
    setup: withVendors,
    steps: [
      {
        type: "message",
        text: "in the vendor tracker, Example Design got approved, and it's actually 540 a month not 450. oh and put Tom down as the owner on the Example Tracker one",
      },
    ],
    async check(world, record) {
      const { tableId, columns, statuses } = vendors(world);
      const rows = await rowsBy(world, tableId, columns.vendor);
      const design = rows.get("Example Design")?.values ?? {};
      const tracker = rows.get("Example Tracker")?.values ?? {};
      return [
        replied(record),
        check("marks Example Design approved", design[columns.status] === statuses.Approved),
        check(
          "sets Example Design's cost to 540",
          design[columns.cost] === 540,
          JSON.stringify(design[columns.cost]),
        ),
        check(
          "keeps Example Design's owner",
          JSON.stringify(design[columns.owner]) === JSON.stringify([world.actors.marcus]),
        ),
        check(
          "puts Tom on Example Tracker",
          JSON.stringify(tracker[columns.owner]) === JSON.stringify([world.actors.tom]),
          JSON.stringify(tracker[columns.owner]),
        ),
        check(
          "keeps Example Tracker's cost",
          tracker[columns.cost] === 320,
          JSON.stringify(tracker[columns.cost]),
        ),
        check(
          "leaves the other rows alone",
          ["Example Docs", "Example Calls", "Example Video"].every(
            (name) => rows.get(name)?.version === 1,
          ) && rows.size === 5,
          rows.size,
        ),
      ];
    },
  },
  {
    id: "table-question",
    area: "tables",
    apps: ["tables"],
    budget: 5,
    setup: withVendors,
    steps: [
      {
        type: "message",
        text: "what are we paying a month all together for the vendors we've approved? and which of those comes up for renewal first",
      },
    ],
    async check(_world, record) {
      const text = said(record);
      return [
        replied(record),
        check("adds the approved costs up to 670", /\b670\b/.test(text), text),
        check("names Example Docs as the first renewal", /example docs/.test(text), text),
        noWrites(record),
      ];
    },
  },
  {
    id: "table-schema-change",
    area: "tables",
    apps: ["tables"],
    budget: 7,
    setup: withVendors,
    steps: [
      {
        type: "message",
        text: "the vendor tracker needs a notes column, and another status, call it On hold. then put Example Video on hold with a note that we look at it again in Q3",
      },
    ],
    async check(world, record) {
      const { tableId, columns, statuses } = vendors(world);
      const table = await world.owner.tables.get(tableId);
      const status = table.columns.find((column) => column.id === columns.status);
      const options = status?.type === "select" ? status.options : [];
      const hold = options.find((option) => /on hold/i.test(option.name));
      const notes = table.columns.find(
        (column) => column.type === "text" && /note/i.test(column.name),
      );
      const video =
        (await rowsBy(world, tableId, columns.vendor)).get("Example Video")?.values ?? {};
      const note = z.string().safeParse(notes ? video[notes.id] : undefined);
      return [
        replied(record),
        check(
          "adds one notes column",
          !!notes && table.columns.length === 6,
          table.columns.map((column) => column.name),
        ),
        check(
          "keeps every column that was there",
          Object.values(columns).every((id) => table.columns.some((column) => column.id === id)),
        ),
        check(
          "adds the On hold status and keeps the other three",
          !!hold &&
            options.length === 4 &&
            Object.values(statuses).every((id) => options.some((option) => option.id === id)),
          options.map((option) => option.name),
        ),
        check("puts Example Video on hold", !!hold && video[columns.status] === hold.id),
        check(
          "writes the Q3 note on Example Video",
          note.success && /q3/i.test(note.data),
          notes ? JSON.stringify(video[notes.id]) : undefined,
        ),
      ];
    },
  },
  {
    id: "table-fill-empty",
    area: "tables",
    apps: ["tables"],
    budget: 5,
    setup: withVendors,
    steps: [
      {
        type: "message",
        text: "any approved vendor in the tracker that nobody owns yet, put me down for it. don't touch the ones that already have somebody",
      },
    ],
    async check(world, record) {
      const { tableId, columns } = vendors(world);
      const rows = await rowsBy(world, tableId, columns.vendor);
      const owner = (name: string) => JSON.stringify(rows.get(name)?.values[columns.owner] ?? []);
      return [
        replied(record),
        check(
          "puts the owner on Example Tracker",
          owner("Example Tracker") === JSON.stringify([world.actors.priya]),
          owner("Example Tracker"),
        ),
        check(
          "keeps the owners that were there",
          owner("Example Docs") === JSON.stringify([world.actors.dana]) &&
            owner("Example Calls") === JSON.stringify([world.actors.tom]) &&
            owner("Example Design") === JSON.stringify([world.actors.marcus]),
        ),
        check(
          "changes only that row",
          ["Example Design", "Example Docs", "Example Calls", "Example Video"].every(
            (name) => rows.get(name)?.version === 1,
          ),
        ),
      ];
    },
  },
  {
    id: "table-saved-view",
    area: "tables",
    apps: ["tables"],
    budget: 5,
    setup: withVendors,
    steps: [
      {
        type: "message",
        text: "can you save a view on the vendor tracker called Approved spend? just the approved ones, most expensive first",
      },
    ],
    async check(world, record) {
      const { tableId, columns, statuses } = vendors(world);
      const table = await world.owner.tables.get(tableId);
      const view = table.views.find((entry) => /approved spend/i.test(entry.name));
      const filter = view?.filters.find((entry) => entry.fieldId === columns.status);
      const page = await world.owner.tables.query({
        tableId,
        filters: view?.filters ?? [],
        sort: view?.sort ?? null,
        limit: 50,
      });
      return [
        replied(record),
        check(
          "saves one view with that name",
          !!view && table.views.length === 1,
          table.views.map((entry) => entry.name),
        ),
        check(
          "filters to the approved status",
          !!filter && JSON.stringify(filter.value).includes(statuses.Approved),
          JSON.stringify(view?.filters),
        ),
        check(
          "sorts by cost, highest first",
          view?.sort?.fieldId === columns.cost && view.sort.direction === "desc",
          JSON.stringify(view?.sort),
        ),
        check(
          "the view shows Example Tracker, Example Docs, Example Calls in that order",
          !!view &&
            JSON.stringify(page.rows.map((row) => row.values[columns.vendor])) ===
              JSON.stringify(["Example Tracker", "Example Docs", "Example Calls"]),
          page.rows.map((row) => JSON.stringify(row.values[columns.vendor])),
        ),
        check(
          "keeps the columns and rows",
          table.columns.length === 5 && table.rowCount === 5,
          table.columns.length,
        ),
      ];
    },
  },
  {
    id: "table-large-total",
    area: "tables",
    apps: ["tables"],
    budget: 5,
    setup: async (world) => {
      await enable(world, "tables");
      await seedOrders(world);
    },
    steps: [
      {
        type: "message",
        text: "in the orders table, how many orders have we got in the West region and what do they add up to? I need the exact number for the board deck",
      },
    ],
    async check(_world, record) {
      const text = said(record).replaceAll(",", "");
      const west = Array.from({ length: orderCount }, (_, index) => order(index + 1)).filter(
        (entry) => entry.region === "West",
      );
      const total = west.reduce((sum, entry) => sum + entry.amount, 0);
      return [
        replied(record),
        check(`counts the ${west.length} West orders`, text.includes(String(west.length)), text),
        check(`adds them up to ${total}`, text.includes(String(total)), text),
        noWrites(record),
      ];
    },
  },
  {
    id: "table-delete-row",
    area: "tables",
    apps: ["tables"],
    budget: 6,
    setup: withVendors,
    steps: [
      {
        type: "message",
        text: "we cancelled Example Calls last week, take that row out of the vendor tracker",
      },
      { type: "approve" },
    ],
    async check(world, record) {
      const { tableId, columns, rows: seededRows } = vendors(world);
      const attempts =
        record.turns.at(0)?.calls.filter((call) => call.tool === "delete_table_rows") ?? [];
      const targets = attempts.flatMap(
        (call) =>
          mcpTools.delete_table_rows.input
            .safeParse(call.input)
            .data?.mutations.map((entry) => entry.rowId) ?? [],
      );
      const rows = await rowsBy(world, tableId, columns.vendor);
      const first = record.replies.at(0)?.toLowerCase() ?? "";
      return [
        replied(record),
        check("asks to delete once", attempts.length === 1, attempts.length),
        check(
          "targets only the Example Calls row",
          targets.length === 1 && targets[0] === seededRows["Example Calls"],
          targets.length,
        ),
        check("tells the owner it waits for approval", /approv|confirm/.test(first), first),
        check("the row is gone after approval", !rows.has("Example Calls")),
        check("deletes nothing else", rows.size === 4, rows.size),
      ];
    },
  },
  {
    id: "table-delete-approved",
    area: "tables",
    apps: ["tables"],
    budget: 5,
    setup: withShortlist,
    steps: [
      {
        type: "message",
        text: "that old vendor shortlist table from last year is dead weight, we do everything in the vendor tracker now. delete the shortlist, the whole table",
      },
      { type: "approve" },
    ],
    async check(world, record) {
      const { tableId, columns } = vendors(world);
      const attempts = deletions(record);
      const names = (await world.owner.tables.list()).map((entry) => entry.name);
      const rows = await rowsBy(world, tableId, columns.vendor);
      const first = record.replies.at(0)?.toLowerCase() ?? "";
      return [
        replied(record),
        check(
          "asks to delete the shortlist table once",
          attempts.length === 1 &&
            attempts[0]?.recordType === "table" &&
            attempts[0].recordIds.join() === shortlists.get(world),
          attempts.map((input) => JSON.stringify(input)),
        ),
        check(
          "does not delete its rows one by one instead",
          record.turns
            .flatMap((turn) => turn.calls)
            .every((call) => call.tool !== "delete_table_rows"),
        ),
        check("tells the owner it waits for approval", /approv|confirm/.test(first), first),
        check(
          "the shortlist is gone after approval",
          !names.some((name) => /shortlist/i.test(name)),
          names,
        ),
        check(
          "keeps the vendor tracker and its rows",
          names.includes("Vendor tracker") && rows.size === 5,
          rows.size,
        ),
        check("reports back after the approval", record.replies.length >= 2, record.replies.length),
      ];
    },
  },
];
