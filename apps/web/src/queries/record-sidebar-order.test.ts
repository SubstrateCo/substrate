import type { RecordSidebar, RecordSidebarAction } from "@substrate/contracts/record-sidebar";

import { recordSidebarGroups } from "./record-sidebar-order";
import { expect, test } from "bun:test";

const sidebar: RecordSidebar = {
  sections: [
    { id: "sales", name: "Sales" },
    { id: "finance", name: "Finance" },
  ],
  items: [
    { id: "leads", sectionId: "sales", sidebarSortKey: "v" },
    { id: "accounts", sectionId: "sales", sidebarSortKey: "a" },
    { id: "private", sectionId: "finance", sidebarSortKey: "b" },
  ],
};
const ids = ["leads", "invoices", "accounts", "costs", "bills"];

test("groups only accessible records, retaining empty groups and the unplaced list order", () => {
  expect(recordSidebarGroups(ids, sidebar)).toEqual([
    { id: "sales", name: "Sales", itemIds: ["accounts", "leads"] },
    { id: "finance", name: "Finance", itemIds: [] },
    { id: null, name: "Ungrouped", itemIds: ["invoices", "costs", "bills"] },
  ]);
});

test("queued moves use the preceding placement and roll back safely if their anchor disappears", () => {
  const changes: RecordSidebarAction[] = [
    { action: "reorder", sectionIds: ["finance", "sales"] },
    { action: "place", entityId: "leads", sectionId: null, afterEntityId: "invoices" },
    { action: "place", entityId: "accounts", sectionId: null, afterEntityId: "leads" },
  ];
  const groups = recordSidebarGroups(ids, sidebar, changes);
  expect(groups.map((group) => group.id)).toEqual(["finance", "sales", null]);
  expect(groups[2]?.itemIds).toEqual(["invoices", "leads", "accounts", "costs", "bills"]);
  expect(recordSidebarGroups(ids, sidebar, changes.slice(2))).toEqual(
    recordSidebarGroups(ids, sidebar),
  );
});
