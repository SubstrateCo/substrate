import type { RecordTypes } from "../records/registry.ts";

export const interfaceRecordTypes = {
  interface: {
    label: "Interface",
    plural: "Interfaces",
    apps: ["interfaces"],
    sharing: "grants",
    context: "link",
    search: true,
    managed: true,
    interfaceLink: true,
    archive: false,
    discuss: false,
    attach: false,
    share: true,
    delete: true,
  },
} as const satisfies RecordTypes<"interface">;
