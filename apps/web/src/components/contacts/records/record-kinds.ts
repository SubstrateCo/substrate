import type { ContactsExport } from "@substrate/contracts/contacts/records";

export type ContactKind = ContactsExport["kind"];

export const sectionLabels: Record<ContactKind, string> = {
  companies: "Companies",
  contacts: "Contacts",
};

export const singularLabels = { companies: "company", contacts: "contact" } as const;
