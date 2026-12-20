import { searchDocument } from "../../core/search/indexing";
import { matchesWords } from "../../core/search/matching";
import type { RecordAdapter, RecordAdapters } from "../context/records/adapter";
import { dealObject } from "./deals/object";
import { crmDealContacts, crmDeals } from "./schema";
import { sql } from "drizzle-orm";

const { companyEntityId: company, contactEntityIds: participants } = dealObject("crm").fields;

export const crmRecordAdapters = {
  deal: {
    structure: [
      {
        relation: "company",
        ids: ({ organizationId, entityId }) => sql`SELECT ${company.binding.select} AS id
          FROM ${crmDeals} WHERE ${crmDeals.organizationId} = ${organizationId}
            AND ${crmDeals.entityId} = ${entityId}`,
      },
      {
        relation: "deal_contact",
        ids: ({ organizationId, entityId }) => sql`SELECT ${crmDealContacts.contactEntityId} AS id
          FROM ${crmDealContacts} WHERE ${crmDealContacts.organizationId} = ${organizationId}
            AND ${crmDealContacts.dealEntityId} = ${entityId}`,
      },
    ],
    contentSearch: ({ organizationId, entityId }, { words }) =>
      sql`EXISTS (SELECT 1 FROM ${crmDeals}
        WHERE ${crmDeals.organizationId} = ${organizationId}
          AND ${crmDeals.entityId} = ${entityId}
          AND ${matchesWords(searchDocument(crmDeals.summary, sql`coalesce(${crmDeals.lostReason}, '')`), words)})`,
  },
} as const satisfies Partial<RecordAdapters>;

/**
 * The contact side of the CRM's structure. Contacts are core, so the contact adapter adds these
 * edges from the CRM, which owns the tables.
 */
export const crmContactEdges = [
  {
    relation: participants.reference.inverse,
    ids: ({ organizationId, entityId }) => sql`SELECT ${crmDealContacts.dealEntityId} AS id
      FROM ${crmDealContacts} WHERE ${crmDealContacts.organizationId} = ${organizationId}
        AND ${crmDealContacts.contactEntityId} = ${entityId}`,
  },
] as const satisfies RecordAdapter["structure"];

/** The company side of the CRM's structure: the deals with the company. */
export const crmCompanyEdges = [
  {
    relation: company.reference.inverse,
    ids: ({ organizationId, entityId }) => sql`SELECT ${crmDeals.entityId} AS id FROM ${crmDeals}
      WHERE ${crmDeals.organizationId} = ${organizationId} AND ${crmDeals.companyEntityId} = ${entityId}`,
  },
] as const satisfies RecordAdapter["structure"];
