import type { RecordTypes } from "../records/registry.ts";

export const calendarRecordTypes = {
  calendar: {
    label: "Calendar",
    plural: "Calendars",
    apps: ["calendar"],
    sharing: "grants",
    context: false,
    search: false,
    managed: false,
    interfaceLink: false,
    archive: false,
    discuss: false,
    attach: false,
    share: false,
    delete: false,
  },
  calendar_event: {
    label: "Event",
    plural: "Events",
    apps: ["calendar"],
    parent: "calendar",
    context: "link",
    search: true,
    managed: false,
    interfaceLink: false,
    archive: false,
    discuss: true,
    attach: true,
    share: false,
    delete: false,
  },
} as const satisfies RecordTypes<"calendar" | "calendar_event">;
