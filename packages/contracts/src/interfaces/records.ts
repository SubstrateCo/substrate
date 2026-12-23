import type { RecordTypes } from "../records/registry.ts";

export const interfaceRecordTypes = {
  interface: {
    label: "Interface",
    plural: "Interfaces",
    apps: ["interfaces"],
    sharing: "grants",
    context: true,
    search: true,
    managed: true,
    sidebarGroups: true,
    interfaceLink: true,
    archive: false,
    discuss: false,
    attach: false,
    share: true,
    delete: true,
  },
} as const satisfies RecordTypes<"interface">;
