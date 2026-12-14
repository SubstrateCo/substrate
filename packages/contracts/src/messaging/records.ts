import type { RecordTypes } from "../records/registry.ts";

export const messagingRecordTypes = {
  channel: {
    label: "Channel",
    plural: "Channels",
    apps: [],
    sharing: "grants",
    context: false,
    search: false,
    managed: true,
    interfaceLink: false,
    archive: true,
    discuss: false,
    attach: false,
    share: false,
    delete: false,
  },
} as const satisfies RecordTypes<"channel">;
