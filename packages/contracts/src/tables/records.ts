import type { RecordTypes } from "../records/registry.ts";

export const tableRecordTypes = {
  table: {
    label: "Table",
    plural: "Tables",
    apps: ["tables"],
    sharing: "grants",
    context: "link",
    search: true,
    managed: true,
    interfaceLink: true,
    archive: false,
    discuss: false,
    attach: false,
  },
  table_row: {
    label: "Table row",
    plural: "Table rows",
    apps: ["tables"],
    parent: "table",
    context: "link",
    search: true,
    managed: false,
    interfaceLink: true,
    archive: false,
    discuss: true,
    attach: true,
  },
} as const satisfies RecordTypes<"table" | "table_row">;
