import type { RecordTypes } from "../records/registry.ts";

export const tableRecordTypes = {
  table: {
    sidebar: true,
    label: "Table",
    plural: "Tables",
    apps: ["tables"],
    sharing: "grants",
    context: true,
    search: true,
    managed: true,
    archive: false,
    discuss: false,
    attach: false,
    share: true,
    delete: true,
  },
  table_row: {
    variants: true,
    label: "Table row",
    plural: "Table rows",
    apps: ["tables"],
    parent: "table",
    context: true,
    search: true,
    managed: false,
    archive: false,
    discuss: true,
    attach: true,
    share: false,
    delete: false,
  },
} as const satisfies RecordTypes<"table" | "table_row">;
