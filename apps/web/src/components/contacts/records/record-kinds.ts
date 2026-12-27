import type { ContactsExport } from "@substrate/contracts/contacts/records";

export type ContactKind = ContactsExport["kind"];

export const singularLabels = { companies: "company", contacts: "contact" } as const;
