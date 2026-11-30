import type { McpInput } from "@substrate/contracts/agent-tools/tools";

import type { RepositoryContext } from "../../core/repository-context";
import type { SessionIdentity } from "../../core/session/identity";
import { companiesRepository } from "../contacts/companies";
import { contactApplicationRepository } from "../contacts/repository";
import { supplied } from "./formatting";
import { linkSummary } from "./links";

/** Companies and affiliations are core: every workspace has them. */
export function mcpCompanyTools(context: RepositoryContext, identity: SessionIdentity) {
  const companies = companiesRepository(context);
  const contacts = contactApplicationRepository(context);
  return {
    async list(input: McpInput<"list_companies">) {
      const limit = input.limit ?? 25;
      const rows = await companies.listCompanies({ ...input, limit });
      const last = rows.at(-1)?.entityId;
      const more =
        rows.length === limit &&
        last !== undefined &&
        (await companies.listCompanies({ ...input, afterEntityId: last, limit: 1 })).length > 0;
      return { items: rows, nextAfterEntityId: more ? last : null };
    },
    async get(input: { entityId: string }) {
      const record = await companies.getCompany(input.entityId);
      return { record, linked: await linkSummary(context, identity, input.entityId) };
    },
    async create(input: McpInput<"create_company">) {
      return { record: await companies.createCompany(input) };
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
    async archive(input: McpInput<"archive_company">) {
      await companies.archiveCompany(input.entityId, input.archived);
      return { record: await companies.getCompany(input.entityId) };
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
