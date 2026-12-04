import type { McpInput } from "@substrate/contracts/agent-tools/tools";
import { crmFromMessage } from "@substrate/contracts/crm/from-message";

import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { companiesRepository } from "../../contacts/companies";
import { contactApplicationRepository } from "../../contacts/repository";
import { createCrmFromMessageInContext } from "../../crm/from-message";
import { form } from "./contacts";
import { supplied } from "../formatting";
import { linkSummary } from "../records/links";
import { afterEntityCursor } from "../pagination";

/** Companies and affiliations are core: every workspace has them. */
export function mcpCompanyTools(context: RepositoryContext, identity: SessionIdentity) {
  const companies = companiesRepository(context);
  const contacts = contactApplicationRepository(context);
  return {
    async list({ cursor, ...input }: McpInput<"list_companies">) {
      const limit = input.limit ?? 25;
      const position = afterEntityCursor(context, "list_companies", { ...input, cursor });
      const rows = await companies.listCompanies({
        ...input,
        afterEntityId: position.value,
        limit,
      });
      const last = rows.at(-1)?.entityId;
      const more =
        rows.length === limit &&
        last !== undefined &&
        (await companies.listCompanies({ ...input, afterEntityId: last, limit: 1 })).length > 0;
      return { items: rows, nextCursor: position.next(more ? last : null) };
    },
    async get(input: { entityId: string }) {
      const record = await companies.getCompany(input.entityId);
      return { record, linked: await linkSummary(context, identity, input.entityId) };
    },
    async create({ sourceMessageId, associate, ...input }: McpInput<"create_company">) {
      if (!sourceMessageId) return { record: await companies.createCompany(input) };
      const { requestId, ...fields } = input;
      const { entityId } = await createCrmFromMessageInContext(
        context,
        identity,
        form(crmFromMessage, {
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
    async update(input: McpInput<"update_company">) {
      const { entityId, requestId: _request, ...changes } = input;
      const { company } = await companies.getCompany(entityId);
      const { name, website, domain, summary } = company;
      return {
        record: await companies.updateCompany(entityId, {
          name,
          website,
          domain,
          summary,
          ...supplied(changes),
        }),
      };
    },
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
