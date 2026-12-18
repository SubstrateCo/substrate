import { companies, contactAffiliations } from "../../core/contacts/companies.schema";
import {
  contactInteractions,
  interactionParticipants,
} from "../../core/contacts/interactions/interactions.schema";
import { contactIdentifiers, contacts } from "../../core/contacts/schema";
import { searchDocument } from "../../core/search/indexing";
import { containsText, matchesWords } from "../../core/search/matching";
import type { RecordAdapters } from "../context/records/adapter";
import { crmCompanyEdges, crmContactEdges } from "../crm/record-adapters";
import { sql } from "drizzle-orm";

export const contactRecordAdapters = {
  contact: {
    structure: [
      {
        relation: "affiliation",
        ids: ({
          organizationId,
          entityId,
        }) => sql`SELECT ${contactAffiliations.companyEntityId} AS id
          FROM ${contactAffiliations} WHERE ${contactAffiliations.organizationId} = ${organizationId}
            AND ${contactAffiliations.contactEntityId} = ${entityId}`,
      },
      ...crmContactEdges,
      {
        relation: "interaction",
        ids: ({
          organizationId,
          entityId,
        }) => sql`SELECT ${interactionParticipants.interactionEntityId} AS id
          FROM ${interactionParticipants}
          WHERE ${interactionParticipants.organizationId} = ${organizationId}
            AND ${interactionParticipants.contactEntityId} = ${entityId}`,
      },
    ],
    contentSearch: ({ organizationId, entityId }, { text, words }) =>
      sql`(EXISTS (SELECT 1 FROM ${contacts}
        WHERE ${contacts.organizationId} = ${organizationId}
          AND ${contacts.entityId} = ${entityId}
          AND (${containsText(sql`coalesce(${contacts.nickname}, '')`, text)}
            OR ${matchesWords(searchDocument(sql`coalesce(${contacts.notes}, '')`), words)}))
        OR EXISTS (SELECT 1 FROM ${contactIdentifiers}
          WHERE ${contactIdentifiers.organizationId} = ${organizationId}
            AND ${contactIdentifiers.contactEntityId} = ${entityId}
            AND ${containsText(contactIdentifiers.value, text)}))`,
  },
  company: {
    structure: [
      {
        relation: "affiliation",
        ids: ({
          organizationId,
          entityId,
        }) => sql`SELECT ${contactAffiliations.contactEntityId} AS id
          FROM ${contactAffiliations} WHERE ${contactAffiliations.organizationId} = ${organizationId}
            AND ${contactAffiliations.companyEntityId} = ${entityId}`,
      },
      ...crmCompanyEdges,
    ],
    contentSearch: ({ organizationId, entityId }, { text, words }) =>
      sql`EXISTS (SELECT 1 FROM ${companies}
        WHERE ${companies.organizationId} = ${organizationId}
          AND ${companies.entityId} = ${entityId}
          AND (${containsText(sql`coalesce(${companies.domain}, '')`, text)}
            OR ${containsText(sql`coalesce(${companies.website}, '')`, text)}
            OR ${matchesWords(searchDocument(companies.summary), words)}))`,
  },
  contact_interaction: {
    structure: [
      {
        relation: "participant",
        ids: ({
          organizationId,
          entityId,
        }) => sql`SELECT ${interactionParticipants.contactEntityId} AS id
          FROM ${interactionParticipants}
          WHERE ${interactionParticipants.organizationId} = ${organizationId}
            AND ${interactionParticipants.interactionEntityId} = ${entityId}`,
      },
    ],
    // An interaction's title is the first line of its summary; search reads the whole summary.
    contentSearch: ({ organizationId, entityId }, { text }) =>
      sql`EXISTS (SELECT 1 FROM ${contactInteractions}
        WHERE ${contactInteractions.organizationId} = ${organizationId}
          AND ${contactInteractions.entityId} = ${entityId}
          AND ${containsText(contactInteractions.summary, text)})`,
  },
} as const satisfies Partial<RecordAdapters>;
