import type { McpInput } from "@substrate/contracts/agent-tools/tools";
import { contactFromMessage } from "@substrate/contracts/contacts/from-message";

import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { companiesRepository } from "../../contacts/companies";
import { createContactFromMessageInContext } from "../../contacts/from-message";
import { contactApplicationRepository } from "../../contacts/repository";
import { supplied } from "../formatting";
import { runRecordBatch } from "../record-batch";
import { withRecordExtensions } from "../record-extensions";
import { linkSummary } from "../records/links";
import { form, pageEntityList } from "./contacts";

/** Companies and affiliations are core: every workspace has them. */
export function mcpCompanyTools(context: RepositoryContext, identity: SessionIdentity) {
  const companies = companiesRepository(context);
  const contacts = contactApplicationRepository(context);
  const createCompany = withRecordExtensions(
    context,
    "company",
    async ({
      sourceMessageId,
      associate,
      requestId,
      ...fields
    }: McpInput<"create_companies">["records"][number] & { requestId: string }) => {
      if (!sourceMessageId)
        return { record: await companies.createCompany({ ...fields, requestId }) };
      const { entityId } = await createContactFromMessageInContext(
        context,
        identity,
        form(contactFromMessage, {
          organizationId: context.scope.organizationId,
          kind: "company",
          messageId: sourceMessageId,
          requestId,
          associate,
          // Asking for this company is the owner's approval of its fields for every reader.
          consentToRecordAudience: true,
          fields,
        }),
      );
      return { record: (await companies.getCompany(entityId)).company };
    },
  );
  return {
    list: (input: McpInput<"list_companies">) =>
      pageEntityList(
        context,
        "list_companies",
        input,
        (page) => companies.listCompanies(page),
        (row) => row.entityId,
      ),
    async get(input: { entityId: string }) {
      const record = await companies.getCompany(input.entityId);
      return { record, linked: await linkSummary(context, identity, input.entityId) };
    },
    create: ({ requestId, records }: McpInput<"create_companies">) =>
      runRecordBatch(
        records,
        (record) => createCompany({ ...record, requestId }),
        (detail) => detail.record.entityId,
      ),
    update: ({ updates }: McpInput<"update_companies">) =>
      runRecordBatch(
        updates,
        async ({ recordId, changes }) =>
          withRecordExtensions(context, "company", async (fields: typeof changes) => ({
            record: await companies.updateCompany(recordId, supplied(fields)),
          }))(changes),
        (detail) => detail.record.entityId,
      ),
    async setAffiliation(input: McpInput<"set_contact_affiliation">) {
      const { requestId: _request, ...affiliation } = input;
      await contacts.setAffiliation(affiliation);
      return { record: await contacts.getContact(input.contactEntityId) };
    },
    async removeAffiliation(input: McpInput<"remove_contact_affiliation">) {
      await contacts.removeAffiliation(input.contactEntityId, input.companyEntityId);
      return { record: await contacts.getContact(input.contactEntityId) };
    },
  };
}
