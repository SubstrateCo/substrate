import type { RecordTypes } from "../records/registry.ts";

const common = {
  extensions: true,
  apps: [],
  sharing: "members",
  context: true,
  search: true,
  managed: false,
  discuss: true,
  attach: true,
  share: false,
} as const;

export const contactRecordTypes = {
  contact: {
    ...common,
    label: "Contact",
    plural: "Contacts",
    archive: true,
    delete: false,
  },
  /** A customer business that contacts work at. Workspace-wide like contacts, and core. */
  company: {
    ...common,
    label: "Company",
    plural: "Companies",
    archive: true,
    delete: false,
  },
  /** A call, meeting or message with one or more contacts. Workspace-wide like contacts. */
  contact_interaction: {
    ...common,
    label: "Interaction",
    plural: "Interactions",
    archive: false,
    delete: true,
  },
} as const satisfies RecordTypes<"contact" | "company" | "contact_interaction">;
