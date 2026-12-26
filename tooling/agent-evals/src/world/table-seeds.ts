import type { RowValues } from "@substrate/contracts/tables/input";

import { day, type World } from "./world.ts";
import { z } from "zod";

const vendorRows = [
  { vendor: "Example Design", status: "Evaluating", cost: 450, owner: "marcus", renewal: 60 },
  { vendor: "Example Docs", status: "Approved", cost: 200, owner: "dana", renewal: 14 },
  { vendor: "Example Tracker", status: "Approved", cost: 320, owner: null, renewal: 30 },
  { vendor: "Example Calls", status: "Approved", cost: 150, owner: "tom", renewal: 45 },
  { vendor: "Example Video", status: "Rejected", cost: 90, owner: "marcus", renewal: null },
] as const;

export async function seedVendors(world: World) {
  const columns = {
    vendor: crypto.randomUUID(),
    status: crypto.randomUUID(),
    cost: crypto.randomUUID(),
    owner: crypto.randomUUID(),
    renewal: crypto.randomUUID(),
  };
  const statuses = {
    Evaluating: crypto.randomUUID(),
    Approved: crypto.randomUUID(),
    Rejected: crypto.randomUUID(),
  };
  const { result: table } = await world.owner.tables.create({
    requestId: crypto.randomUUID(),
    name: "Vendor tracker",
    columns: [
      { id: columns.vendor, name: "Vendor", type: "text", multiline: false },
      {
        id: columns.status,
        name: "Status",
        type: "select",
        options: Object.entries(statuses).map(([name, id]) => ({ id, name })),
      },
      {
        id: columns.cost,
        name: "Monthly cost",
        type: "number",
        format: "currency",
        currency: "USD",
        decimals: 2,
      },
      { id: columns.owner, name: "Owner", type: "actor", multiple: false },
      { id: columns.renewal, name: "Renewal", type: "date" },
    ],
  });
  const { result: made } = await world.owner.tables.mutate({
    requestId: crypto.randomUUID(),
    tableId: table.entityId,
    expectedSchemaVersion: table.schemaVersion,
    mutations: vendorRows.map((row) => {
      const values: RowValues = {
        [columns.vendor]: row.vendor,
        [columns.status]: statuses[row.status],
        [columns.cost]: row.cost,
      };
      if (row.owner) values[columns.owner] = [world.actors[row.owner]];
      if (row.renewal !== null) values[columns.renewal] = day(row.renewal);
      return { action: "create" as const, values };
    }),
  });
  const rows: Record<string, string> = {};
  for (const row of made.rows) {
    rows[z.string().parse(row.values[columns.vendor])] = row.entityId;
  }
  return { tableId: table.entityId, columns, statuses, rows };
}
export type Vendors = Awaited<ReturnType<typeof seedVendors>>;

export async function rowsBy(world: World, tableId: string, columnId: string) {
  const page = await world.owner.tables.query({ tableId, filters: [], sort: null, limit: 100 });
  if (page.nextCursor) throw new Error("The fixture exceeds one page.");
  return new Map(page.rows.map((row) => [z.string().parse(row.values[columnId]), row]));
}

export const order = (index: number) => ({
  name: `ORD-${String(index).padStart(3, "0")}`,
  region: (["North", "West", "East", "West"] as const)[index % 4]!,
  amount: 100 + ((index * 37) % 400),
});
export const orderCount = 230;

export async function seedOrders(world: World) {
  const columns = {
    order: crypto.randomUUID(),
    region: crypto.randomUUID(),
    amount: crypto.randomUUID(),
  };
  const regions = {
    North: crypto.randomUUID(),
    West: crypto.randomUUID(),
    East: crypto.randomUUID(),
  };
  const { result: table } = await world.owner.tables.create({
    requestId: crypto.randomUUID(),
    name: "Orders",
    columns: [
      { id: columns.order, name: "Order", type: "text", multiline: false },
      {
        id: columns.region,
        name: "Region",
        type: "select",
        options: Object.entries(regions).map(([name, id]) => ({ id, name })),
      },
      {
        id: columns.amount,
        name: "Amount",
        type: "number",
        format: "currency",
        currency: "USD",
        decimals: 2,
      },
    ],
  });
  const all = Array.from({ length: orderCount }, (_, index) => order(index + 1));
  for (let start = 0; start < all.length; start += 100)
    await world.owner.tables.mutate({
      requestId: crypto.randomUUID(),
      tableId: table.entityId,
      expectedSchemaVersion: table.schemaVersion,
      mutations: all.slice(start, start + 100).map((entry) => ({
        action: "create" as const,
        values: {
          [columns.order]: entry.name,
          [columns.region]: regions[entry.region],
          [columns.amount]: entry.amount,
        },
      })),
    });
  return { tableId: table.entityId, columns, regions };
}
