import type { RecordTypes } from "../records/registry.ts";

export const interfaceRecordTypes = {
  interface: {
    label: "Interface",
    plural: "Interfaces",
    apps: [],
    sharing: "grants",
    context: true,
    search: true,
    managed: true,
    archive: true,
    discuss: false,
    attach: false,
    share: true,
    sidebar: true,
    delete: true,
  },
} as const satisfies RecordTypes<"interface">;
