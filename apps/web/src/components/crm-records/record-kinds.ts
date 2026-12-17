import type { CrmExport, DealOutcome } from "@substrate/contracts/crm/input";

import { numberFormat } from "@/components/data-table/columns/number-format";

export const crmSections = ["deals", "settings"] as const;
export type CrmSection = (typeof crmSections)[number];
/** The record lists: people and companies in Contacts, deals in CRM. */
export type CrmKind = CrmExport["kind"];

export const sectionLabels: Record<CrmSection | CrmKind, string> = {
  companies: "Companies",
  contacts: "Contacts",
  deals: "Deals",
  settings: "Settings",
};

export const singularLabels = { companies: "company", contacts: "contact", deals: "deal" } as const;
const outcomeLabels = { open: "Open", won: "Won", lost: "Lost" } as const;
export const outcomeOptions = (["open", "won", "lost"] as const).map((value) => ({
  value,
  label: outcomeLabels[value],
}));
export function outcomeLabel(outcome: DealOutcome) {
  return outcomeLabels[outcome];
}
export function dealAmount(amount: string | null, currency: string | null) {
  if (amount === null) return "Amount not set";
  return numberFormat(
    "en-US",
    currency ? { style: "currency", currency } : { maximumFractionDigits: 4 },
  ).format(Number(amount));
}
