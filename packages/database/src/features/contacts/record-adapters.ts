import { contactAffiliations } from "../../core/contacts/companies.schema";
import {
  contactInteractions,
  interactionParticipants,
} from "../../core/contacts/interactions/interactions.schema";
import { containsText } from "../../core/search/matching";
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
