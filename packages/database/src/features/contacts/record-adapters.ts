import { workspaceContacts } from "../../core/contacts/workspace";
import { fieldActive } from "../../core/objects/availability";
import { searchDocument } from "../../core/search/indexing";
import { containsText, matchesWords } from "../../core/search/matching";
import type { RecordAdapters } from "../context/records/adapter";
import { sql } from "drizzle-orm";

export const contactRecordAdapters = {
  contact: {
    structure: [
      {
        relation: "affiliation",
        ids: ({ organizationId, entityId }) => {
          const { contactAffiliations } = workspaceContacts(organizationId);
          return sql`SELECT ${contactAffiliations.companyEntityId} AS id
          FROM ${contactAffiliations} WHERE ${contactAffiliations.organizationId} = ${organizationId}
            AND ${contactAffiliations.contactEntityId} = ${entityId}`;
        },
      },
      {
        relation: "interaction",
        ids: ({ organizationId, entityId }) => {
          const { interactionParticipants } = workspaceContacts(organizationId);
          return sql`SELECT ${interactionParticipants.interactionEntityId} AS id
          FROM ${interactionParticipants}
          WHERE ${interactionParticipants.organizationId} = ${organizationId}
            AND ${interactionParticipants.contactEntityId} = ${entityId}`;
        },
      },
    ],
    contentSearch: ({ organizationId, entityId }, { text, words }) => {
      const { contacts, contactIdentifiers } = workspaceContacts(organizationId);
      return sql`(EXISTS (SELECT 1 FROM ${contacts}
        WHERE ${contacts.organizationId} = ${organizationId}
          AND ${contacts.entityId} = ${entityId}
          AND (${containsText(sql`coalesce(${contacts.nickname}, '')`, text)}
            OR (${fieldActive(organizationId, "contact", "notes")}
              AND ${matchesWords(searchDocument(sql`coalesce(${contacts.notes}, '')`), words)})))
        OR EXISTS (SELECT 1 FROM ${contactIdentifiers}
          WHERE ${contactIdentifiers.organizationId} = ${organizationId}
            AND ${contactIdentifiers.contactEntityId} = ${entityId}
            AND ${containsText(contactIdentifiers.value, text)}))`;
    },
  },
  company: {
    structure: [
      {
        relation: "affiliation",
        ids: ({ organizationId, entityId }) => {
          const { contactAffiliations } = workspaceContacts(organizationId);
          return sql`SELECT ${contactAffiliations.contactEntityId} AS id
          FROM ${contactAffiliations} WHERE ${contactAffiliations.organizationId} = ${organizationId}
            AND ${contactAffiliations.companyEntityId} = ${entityId}`;
        },
      },
    ],
    contentSearch: ({ organizationId, entityId }, { text, words }) => {
      const { companies } = workspaceContacts(organizationId);
      return sql`EXISTS (SELECT 1 FROM ${companies}
        WHERE ${companies.organizationId} = ${organizationId}
          AND ${companies.entityId} = ${entityId}
          AND ((${fieldActive(organizationId, "company", "domain")}
              AND ${containsText(sql`coalesce(${companies.domain}, '')`, text)})
            OR (${fieldActive(organizationId, "company", "website")}
              AND ${containsText(sql`coalesce(${companies.website}, '')`, text)})
            OR (${fieldActive(organizationId, "company", "summary")}
              AND ${matchesWords(searchDocument(companies.summary), words)})))`;
    },
  },
  contact_interaction: {
    structure: [
      {
        relation: "participant",
        ids: ({ organizationId, entityId }) => {
          const { interactionParticipants } = workspaceContacts(organizationId);
          return sql`SELECT ${interactionParticipants.contactEntityId} AS id
          FROM ${interactionParticipants}
          WHERE ${interactionParticipants.organizationId} = ${organizationId}
            AND ${interactionParticipants.interactionEntityId} = ${entityId}`;
        },
      },
    ],
    // An interaction's title is the first line of its summary; search reads the whole summary.
    contentSearch: ({ organizationId, entityId }, { text }) => {
      const { contactInteractions } = workspaceContacts(organizationId);
      return sql`EXISTS (SELECT 1 FROM ${contactInteractions}
        WHERE ${contactInteractions.organizationId} = ${organizationId}
          AND ${contactInteractions.entityId} = ${entityId}
          AND ${containsText(contactInteractions.summary, text)})`;
    },
  },
} as const satisfies Partial<RecordAdapters>;
