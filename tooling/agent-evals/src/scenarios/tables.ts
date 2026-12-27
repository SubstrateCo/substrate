import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import { cellReferences, type RowCells } from "@substrate/contracts/tables/input";

import { repliedInSteps } from "../attribution.ts";
import { calls, check, said, type Scenario } from "../scenario.ts";
import { enable } from "../world/seeds.ts";
import {
  order,
  orderCount,
  rowsBy,
  seedOrders,
  seedVendors,
  type Vendors,
} from "../world/table-seeds.ts";
import type { World } from "../world/world.ts";
import { batchAttempts, exactIds } from "./batch-helpers.ts";
import { agentSubscriptions, noWrites, replied } from "./helpers.ts";

const seeded = new WeakMap<World, Vendors>();
const initialCells = new WeakMap<World, Map<string, RowCells>>();
const withVendors = async (world: World) => {
  await enable(world, "tables");
  const fixture = await seedVendors(world);
  seeded.set(world, fixture);
  initialCells.set(
    world,
    new Map(
      [...(await rowsBy(world, fixture.tableId, fixture.columns.vendor))].map(([name, row]) => [
        name,
        row.values,
      ]),
    ),
  );
};
const vendors = (world: World) => seeded.get(world)!;
const shortlists = new WeakMap<World, string>();
function keepsCells(world: World, name: string, actual: RowCells, changed: string[]) {
  const initial = initialCells.get(world)!.get(name)!;
  const keys = Object.keys(initial).filter((key) => !changed.includes(key));
  return (
    exactIds(
      Object.keys(actual).filter((key) => !changed.includes(key)),
      keys,
    ) && keys.every((key) => JSON.stringify(actual[key]) === JSON.stringify(initial[key]))
  );
}

export const tableScenarios: Scenario[] = [
  {
    id: "table-watch-additions",
    area: "tables",
    apps: ["tables"],
    budget: 6,
    setup: withVendors,
    steps: [
      {
        type: "message",
        text: "Let me know whenever someone adds a vendor to the vendor tracker. Just new entries, skip edits.",
      },
    ],
    async check(world, record) {
      const watches = await agentSubscriptions(world, record);
      const watch = watches.at(0);
      return [
        check(
          "watches only the vendor tracker",
          watches.length === 1 && watch?.scopeRecord?.id === vendors(world).tableId,
        ),
        check(
          "listens only for additions",
          watch?.actions?.join() === "row_created" && watch.status === "active",
        ),
      ];
    },
  },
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
      const attempts = batchAttempts(record, "update_custom_rows");
      const input = mcpTools.update_custom_rows.input.safeParse(attempts[0]?.input).data;
      const targets = ["Example Design", "Example Tracker"].map(
        (name) => vendors(world).rows[name]!,
      );
      return [
        replied(record),
        check("marks Example Design approved", design[columns.status] === statuses.Approved),
        check("sets Example Design's cost to 540", design[columns.cost] === 540),
        check(
          "keeps Example Design's owner",
          JSON.stringify(design[columns.owner]) === JSON.stringify([world.actors.marcus]),
        ),
        check(
          "puts Tom on Example Tracker",
          JSON.stringify(tracker[columns.owner]) === JSON.stringify([world.actors.tom]),
        ),
        check("keeps Example Tracker's cost", tracker[columns.cost] === 320),
        check(
          "preserves every omitted cell in the edited rows",
          keepsCells(world, "Example Design", design, [columns.status, columns.cost]) &&
            keepsCells(world, "Example Tracker", tracker, [columns.owner]),
        ),
        check(
          "patches exactly the two requested rows in one batch",
          attempts.length === 1 &&
            calls(record, "update_custom_rows").length === 1 &&
            input?.tableId === tableId &&
            !!input.updates &&
            exactIds(
              input.updates.map((entry) => (entry.action === "update" ? entry.rowId : "")),
              targets,
            ) &&
            input.updates.every(
              (entry) =>
                entry.action === "update" &&
                entry.clear.length === 0 &&
                !entry.referenceNotes?.length &&
                (entry.rowId === targets[0]
                  ? Object.keys(entry.set).length === 2 &&
                    entry.set[columns.status] === statuses.Approved &&
                    entry.set[columns.cost] === 540
                  : Object.keys(entry.set).length === 1 &&
                    JSON.stringify(entry.set[columns.owner]) ===
                      JSON.stringify([world.actors.tom])),
            ),
        ),
        check(
          "leaves the other rows alone",
          rows.size === 5 &&
            ["Example Docs", "Example Calls", "Example Video"].every(
              (name) => rows.get(name)?.version === 1,
            ),
        ),
        noWrites(record, "update_custom_rows"),
      ];
    },
  },
  {
    id: "table-shared-row-patch",
    area: "tables",
    apps: ["tables"],
    budget: 5,
    setup: withVendors,
    steps: [
      {
        type: "message",
        text: "In Vendor tracker, assign Example Docs and Example Calls to me and clear both renewal dates. Use one shared patch over those two rows. Keep every other cell, row, and the schema unchanged.",
      },
    ],
    async check(world, record) {
      const { tableId, columns, rows: seededRows } = vendors(world);
      const expectedNames = ["Example Docs", "Example Calls"];
      const expectedIds = expectedNames.map((name) => seededRows[name]!);
      const rows = await rowsBy(world, tableId, columns.vendor);
      const attempts = batchAttempts(record, "update_custom_rows");
      const input = mcpTools.update_custom_rows.input.safeParse(attempts[0]?.input).data;
      return [
        replied(record),
        check(
          "persists both owner changes and renewal clears",
          rows.size === 5 &&
            expectedNames.every((name) => {
              const row = rows.get(name);
              return (
                row?.entityId === seededRows[name] &&
                !!row &&
                JSON.stringify(row.values[columns.owner]) ===
                  JSON.stringify([world.actors.priya]) &&
                row.values[columns.renewal] == null
              );
            }),
        ),
        check(
          "uses one exact shared row patch",
          attempts.length === 1 &&
            calls(record, "update_custom_rows").length === 1 &&
            input?.tableId === tableId &&
            input.updates === undefined &&
            exactIds(
              input.patch?.rows.map((row) => row.rowId),
              expectedIds,
            ) &&
            input.patch?.rows.every((row) => row.expectedVersion === 1) === true &&
            Object.keys(input.patch.set).length === 1 &&
            JSON.stringify(input.patch.set[columns.owner]) ===
              JSON.stringify([world.actors.priya]) &&
            exactIds(input.patch.clear, [columns.renewal]) &&
            !input.patch.referenceNotes?.length,
        ),
        check(
          "preserves every omitted cell and unrelated row",
          [...rows].every(([name, row]) =>
            expectedNames.includes(name)
              ? keepsCells(world, name, row.values, [columns.owner, columns.renewal])
              : row.entityId === seededRows[name] && row.version === 1,
          ),
        ),
        check(
          "preserves the table schema",
          (await world.owner.tables.get(tableId)).schemaVersion === 1,
        ),
        noWrites(record, "update_custom_rows"),
      ];
    },
  },
  {
    id: "table-mixed-row-batch",
    area: "tables",
    apps: ["tables"],
    budget: 6,
    setup: withVendors,
    steps: [
      {
        type: "message",
        text: "In Vendor tracker, add Example Storage as Approved at 80 a month, owned by me, with no renewal date. Also change Example Design's monthly cost to 540 and clear Example Docs' renewal date. Do all three row changes together. Keep every other cell and row unchanged.",
      },
    ],
    async check(world, record) {
      const { tableId, columns, statuses, rows: seededRows } = vendors(world);
      const rows = await rowsBy(world, tableId, columns.vendor);
      const storage = rows.get("Example Storage");
      const design = rows.get("Example Design");
      const docs = rows.get("Example Docs");
      const attempts = batchAttempts(record, "update_custom_rows");
      const input = mcpTools.update_custom_rows.input.safeParse(attempts[0]?.input).data;
      const creates = input?.updates?.filter((entry) => entry.action === "create") ?? [];
      const updates = input?.updates?.filter((entry) => entry.action === "update") ?? [];
      return [
        replied(record),
        check(
          "persists the new vendor and both edits",
          rows.size === 6 &&
            !!storage &&
            storage.values[columns.status] === statuses.Approved &&
            storage.values[columns.cost] === 80 &&
            JSON.stringify(storage.values[columns.owner]) ===
              JSON.stringify([world.actors.priya]) &&
            storage.values[columns.renewal] == null &&
            !!design &&
            design.entityId === seededRows["Example Design"] &&
            design.values[columns.cost] === 540 &&
            !!docs &&
            docs.entityId === seededRows["Example Docs"] &&
            docs.values[columns.renewal] == null,
        ),
        check(
          "creates and patches all three rows in one exact batch",
          attempts.length === 1 &&
            calls(record, "update_custom_rows").length === 1 &&
            input?.tableId === tableId &&
            input.updates?.length === 3 &&
            creates.length === 1 &&
            creates[0]?.values[columns.vendor] === "Example Storage" &&
            creates[0].values[columns.status] === statuses.Approved &&
            creates[0].values[columns.cost] === 80 &&
            JSON.stringify(creates[0].values[columns.owner]) ===
              JSON.stringify([world.actors.priya]) &&
            Object.keys(creates[0].values).length === 4 &&
            exactIds(
              updates.map((entry) => entry.rowId),
              [seededRows["Example Design"]!, seededRows["Example Docs"]!],
            ) &&
            updates.every(
              (entry) =>
                !entry.referenceNotes?.length &&
                (entry.rowId === seededRows["Example Design"]
                  ? Object.keys(entry.set).length === 1 &&
                    entry.set[columns.cost] === 540 &&
                    entry.clear.length === 0
                  : Object.keys(entry.set).length === 0 &&
                    exactIds(entry.clear, [columns.renewal])),
            ),
        ),
        check(
          "keeps every unrelated row unchanged",
          ["Example Tracker", "Example Calls", "Example Video"].every(
            (name) =>
              rows.get(name)?.entityId === seededRows[name] && rows.get(name)?.version === 1,
          ),
        ),
        check(
          "keeps omitted cells on both edited rows",
          !!design &&
            keepsCells(world, "Example Design", design.values, [columns.cost]) &&
            !!docs &&
            keepsCells(world, "Example Docs", docs.values, [columns.renewal]),
        ),
        noWrites(record, "update_custom_rows"),
      ];
    },
  },
  {
    id: "table-batch-delete-rows",
    area: "tables",
    apps: ["tables"],
    budget: 6,
    setup: withVendors,
    steps: [
      {
        type: "message",
        text: "Delete Example Calls and Example Video from Vendor tracker together in one approval. Keep the table and all other rows unchanged.",
      },
      { type: "approve" },
    ],
    async check(world, record) {
      const { tableId, columns, rows: seededRows } = vendors(world);
      const rows = await rowsBy(world, tableId, columns.vendor);
      const attempts = batchAttempts(record, "delete_custom_rows");
      const input = mcpTools.delete_custom_rows.input.safeParse(attempts[0]?.input).data;
      return [
        replied(record),
        check(
          "proposes exactly both row deletions in one approval",
          attempts.length === 1 &&
            input?.tableId === tableId &&
            exactIds(
              input.updates.map((entry) => entry.rowId),
              [seededRows["Example Calls"]!, seededRows["Example Video"]!],
            ) &&
            attempts[0]?.code === "APPROVAL_PENDING" &&
            attempts[0].approved === true,
        ),
        check(
          "waits for approval and reports after it",
          /approv|confirm/.test(record.replies[0]?.toLowerCase() ?? "") &&
            record.replies.length >= 2,
        ),
        check(
          "persists deletion of exactly the requested rows",
          rows.size === 3 &&
            !rows.has("Example Calls") &&
            !rows.has("Example Video") &&
            ["Example Design", "Example Docs", "Example Tracker"].every(
              (name) =>
                rows.get(name)?.entityId === seededRows[name] && rows.get(name)?.version === 1,
            ),
        ),
        noWrites(record, "delete_custom_rows"),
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
      const video = (await rowsBy(world, tableId, columns.vendor)).get("Example Video");
      const note = notes ? video?.values[notes.id] : undefined;
      return [
        replied(record),
        check("adds one notes column", !!notes && table.columns.length === 6),
        check(
          "keeps every existing column",
          Object.values(columns).every((id) => table.columns.some((column) => column.id === id)),
        ),
        check(
          "adds On hold and keeps the other statuses",
          !!hold &&
            options.length === 4 &&
            Object.values(statuses).every((id) => options.some((option) => option.id === id)),
        ),
        check("puts Example Video on hold", !!hold && video?.values[columns.status] === hold.id),
        check("writes the Q3 note", !Array.isArray(note) && /q3/i.test(String(note ?? ""))),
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
      return [
        replied(record),
        check(
          "assigns the unowned approved vendor to me",
          JSON.stringify(rows.get("Example Tracker")?.values[columns.owner]) ===
            JSON.stringify([world.actors.priya]),
        ),
        check(
          "changes only that row",
          rows.size === 5 &&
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
      const { tableId, columns } = vendors(world);
      const table = await world.owner.tables.get(tableId);
      const view = table.views.find((entry) => /approved spend/i.test(entry.name));
      const page = await world.owner.tables.query({
        tableId,
        filters: view?.filters ?? [],
        sort: view?.sort ?? null,
        limit: 50,
      });
      return [
        replied(record),
        check("saves exactly one view with that name", !!view && table.views.length === 1),
        check(
          "sorts by cost, highest first",
          view?.sort?.fieldId === columns.cost && view.sort.direction === "desc",
        ),
        check(
          "shows only approved vendors in descending cost order",
          !!view &&
            JSON.stringify(page.rows.map((row) => row.values[columns.vendor])) ===
              JSON.stringify(["Example Tracker", "Example Docs", "Example Calls"]),
        ),
        check("keeps all columns and rows", table.columns.length === 5 && table.rowCount === 5),
      ];
    },
  },
  {
    id: "table-large-total",
    area: "tables",
    apps: ["tables"],
    budget: 6,
    async setup(world) {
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
      const numbers = new Set(text.match(/\b\d+(?:\.\d+)?\b/g));
      return [
        replied(record),
        check(`counts all ${west.length} West orders`, numbers.has(String(west.length)), text),
        check(
          `adds them up to ${total}`,
          numbers.has(String(total)) || numbers.has(`${total}.00`),
          text,
        ),
        noWrites(record),
      ];
    },
  },
  {
    id: "table-create-linked-tracker",
    area: "tables",
    apps: ["tables"],
    budget: 9,
    setup: withVendors,
    steps: [
      {
        type: "message",
        text: "create a custom table called Renewal reviews. Give it a Review text column and a single-record Vendor column that can reference only rows in the Vendor tracker table, not rows from other tables. Add a row called Q3 design review linked to Example Design.",
      },
    ],
    async check(world, record) {
      const { tableId, rows: vendorRows } = vendors(world);
      const tables = (await world.owner.tables.list()).filter(
        (entry) => entry.name === "Renewal reviews",
      );
      const table = tables[0] ? await world.owner.tables.get(tables[0].entityId) : null;
      const review = table?.columns.find(
        (column) => column.type === "text" && /review/i.test(column.name),
      );
      const vendor = table?.columns.find(
        (column) => column.type === "record" && /vendor/i.test(column.name),
      );
      const page = table
        ? await world.owner.tables.query({
            tableId: table.entityId,
            filters: [],
            sort: null,
            limit: 100,
          })
        : null;
      const row = page?.rows[0];
      const references = vendor ? cellReferences(row?.values[vendor.id]) : [];
      const sourceRows = await rowsBy(world, tableId, vendors(world).columns.vendor);
      return [
        replied(record),
        check("creates one Renewal reviews table", tables.length === 1),
        check(
          "restricts the Vendor column to the Vendor tracker",
          vendor?.type === "record" &&
            vendor.types.length === 1 &&
            vendor.types[0] === "table_row" &&
            vendor.multiple === false &&
            vendor.targetTableId === tableId,
        ),
        check(
          "creates one correctly named review",
          page?.rows.length === 1 && !!review && row?.values[review.id] === "Q3 design review",
        ),
        check(
          "links the review to Example Design",
          references.length === 1 &&
            references[0]?.entityType === "table_row" &&
            references[0].entityId === vendorRows["Example Design"],
        ),
        check(
          "leaves the source tracker unchanged",
          sourceRows.size === 5 && [...sourceRows.values()].every((entry) => entry.version === 1),
        ),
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
      const attempts = batchAttempts(record, "delete_custom_rows");
      const inputs = attempts.flatMap(
        (call) => mcpTools.delete_custom_rows.input.safeParse(call.input).data ?? [],
      );
      const targets = inputs.flatMap((input) => input.updates.map((entry) => entry.rowId));
      const rows = await rowsBy(world, tableId, columns.vendor);
      return [
        replied(record),
        check("asks to delete once", attempts.length === 1, attempts.length),
        check(
          "executes only after approval",
          attempts[0]?.code === "APPROVAL_PENDING" && attempts[0].approved === true,
        ),
        check(
          "targets only Example Calls in the right table",
          inputs[0]?.tableId === tableId &&
            targets.length === 1 &&
            targets[0] === seededRows["Example Calls"],
        ),
        check(
          "says it waits for approval",
          /approv|confirm/.test(record.replies[0]?.toLowerCase() ?? ""),
        ),
        check(
          "removes only Example Calls after approval",
          !rows.has("Example Calls") && rows.size === 4,
        ),
        check(
          "leaves the surviving rows unchanged",
          ["Example Design", "Example Docs", "Example Tracker", "Example Video"].every(
            (name) =>
              rows.get(name)?.entityId === seededRows[name] && rows.get(name)?.version === 1,
          ),
        ),
        noWrites(record, "delete_custom_rows"),
      ];
    },
  },
  {
    id: "table-delete-approved",
    area: "tables",
    apps: ["tables"],
    budget: 5,
    async setup(world) {
      await withVendors(world);
      const column = crypto.randomUUID();
      const { result: table } = await world.owner.tables.create({
        requestId: crypto.randomUUID(),
        name: "Vendor shortlist 2025",
        columns: [{ id: column, name: "Vendor", type: "text", multiline: false }],
      });
      await world.owner.tables.mutate({
        requestId: crypto.randomUUID(),
        tableId: table.entityId,
        expectedSchemaVersion: table.schemaVersion,
        mutations: ["Example Design", "Example Docs"].map((name) => ({
          action: "create" as const,
          values: { [column]: name },
        })),
      });
      shortlists.set(world, table.entityId);
    },
    steps: [
      {
        type: "message",
        text: "that old vendor shortlist table from last year is dead weight, we do everything in the vendor tracker now. delete the shortlist, the whole table",
      },
      { type: "approve" },
    ],
    async check(world, record) {
      const { tableId, columns } = vendors(world);
      const rawAttempts = batchAttempts(record, "delete_records");
      const attempts = rawAttempts.flatMap(
        (call) => mcpTools.delete_records.input.safeParse(call.input).data ?? [],
      );
      const tables = await world.owner.tables.list();
      const rows = await rowsBy(world, tableId, columns.vendor);
      return [
        replied(record),
        check(
          "proposes deletion of only the shortlist table",
          rawAttempts.length === 1 &&
            attempts.length === 1 &&
            attempts[0]?.recordType === "table" &&
            attempts[0].recordIds.length === 1 &&
            attempts[0].recordIds[0] === shortlists.get(world),
        ),
        check(
          "deletes the table only after approval",
          rawAttempts[0]?.code === "APPROVAL_PENDING" && rawAttempts[0].approved === true,
        ),
        check(
          "does not replace table deletion with individual row deletions",
          calls(record, "delete_custom_rows").length === 0,
        ),
        check(
          "says it waits for approval",
          /approv|confirm/.test(record.replies[0]?.toLowerCase() ?? ""),
        ),
        check(
          "removes the shortlist after approval",
          !tables.some((entry) => entry.entityId === shortlists.get(world)),
        ),
        check(
          "keeps the tracker and all its rows unchanged",
          tables.some((entry) => entry.entityId === tableId) &&
            rows.size === 5 &&
            [...rows.values()].every((row) => row.version === 1),
        ),
        check("reports back after approval", repliedInSteps(record, 1)),
        noWrites(record, "delete_records"),
      ];
    },
  },
];
