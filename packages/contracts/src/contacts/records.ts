import type { RecordTypes } from "../records/registry.ts";

export const contactRecordTypes = {
  contact: {
    label: "Contact",
    plural: "Contacts",
    apps: [],
    sharing: "members",
    context: "link",
    search: true,
    managed: false,
    interfaceLink: true,
    archive: true,
    discuss: true,
    attach: true,
  },
  /** A customer business that contacts work at. Workspace-wide like contacts, and core. */
  company: {
    label: "Company",
    plural: "Companies",
    apps: [],
    sharing: "members",
    context: "link",
    search: true,
    managed: false,
    interfaceLink: true,
    archive: true,
    discuss: true,
    attach: true,
  },
  /** A call, meeting or message with one or more contacts. Workspace-wide like contacts. */
  contact_interaction: {
    label: "Interaction",
    plural: "Interactions",
    apps: [],
    sharing: "members",
    context: "link",
    search: true,
    managed: false,
    interfaceLink: false,
    archive: false,
    discuss: true,
    attach: true,
  },
} as const satisfies RecordTypes<"contact" | "company" | "contact_interaction">;
