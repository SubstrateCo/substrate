import type { McpInput } from "@substrate/contracts/agent-tools/tools";
import { contactFromMessage } from "@substrate/contracts/contacts/from-message";

import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { companiesRepository } from "../../contacts/companies";
import { createContactFromMessageInContext } from "../../contacts/from-message";
import { supplied } from "../formatting";
import { withRecordExtensions } from "../record-extensions";
import { linkSummary } from "../records/links";
import { form, pageEntityList, writeCustomerBatch } from "./contacts";

/** Companies and affiliations are core: every workspace has them. */
export function mcpCompanyTools(context: RepositoryContext, identity: SessionIdentity) {
  const companies = companiesRepository(context);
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
      return { record: { entityId } };
    },
  );
  const updateCompany = withRecordExtensions(
    context,
    "company",
    async ({
      recordId,
      ...fields
    }: McpInput<"update_companies">["updates"][number]["changes"] & {
      recordId: string;
    }) => ({ record: await companies.updateCompany(recordId, supplied(fields)) }),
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
    async create({ requestId, records, returning }: McpInput<"create_companies">) {
      return writeCustomerBatch(
        records,
        returning,
        (record) => createCompany({ ...record, requestId }),
        async (result, input, recordId) =>
          input.sourceMessageId
            ? { ...result, record: (await companies.getCompany(recordId)).company }
            : result,
      );
    },
    async update({ updates, returning }: McpInput<"update_companies">) {
      return writeCustomerBatch(
        updates,
        returning,
        ({ recordId, changes }) => updateCompany({ recordId, ...changes }),
        async (result) => result,
      );
    },
  };
}
