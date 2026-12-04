import { companies } from "../../../core/contacts/companies.schema";
import { contactInteractions } from "../../../core/contacts/interactions/interactions.schema";
import { contacts } from "../../../core/contacts/schema";
import { unarchivedCondition } from "../../../core/entities/archive";
import { crmDeals } from "../../crm/schema";

const target = <
  Table extends typeof contacts | typeof companies | typeof crmDeals | typeof contactInteractions,
>(
  table: Table,
) => ({ table, active: unarchivedCondition(table.organizationId, table.entityId) });

/** CRM records that context views link. Their titles are on `entities`. */
export const crmContextTargets = {
  contact: target(contacts),
  company: target(companies),
  deal: target(crmDeals),
  // An interaction's title is the first line of its summary; search reads the whole summary.
  contact_interaction: { ...target(contactInteractions), text: contactInteractions.summary },
};

export type CrmContextType = keyof typeof crmContextTargets;
export function isCrmContextType(type: string): type is CrmContextType {
  return Object.hasOwn(crmContextTargets, type);
}
