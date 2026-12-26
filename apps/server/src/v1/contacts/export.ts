import type { ContactsExport } from "@substrate/contracts/contacts/records";

import type { ExportRecord } from "../../shared/export/types";
import type { WorkspaceScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";

export function exportContacts(scope: WorkspaceScope, input: ContactsExport) {
  return serviceResult(async () => {
    const retired = await scope.repositories.contactRecords.requireExportAccess(input.kind);
    const headers = {
      companies: ["entityId", "name", "website", "domain", "archivedAt"],
      contacts: ["entityId", "displayName", "givenName", "familyName", "archivedAt"],
    };
    const columns = headers[input.kind].filter((key) => !retired.includes(key));
    const pageLimit = 100;

    async function fetchPage(
      afterEntityId?: string,
    ): Promise<(ExportRecord & { entityId: string })[]> {
      const options = {
        limit: pageLimit,
        afterEntityId,
        archived: input.archived,
        search: input.search,
        sort: "name" as const,
      };
      if (input.kind === "companies") {
        return scope.repositories.companies.listCompanies(options);
      }
      return (await scope.repositories.contacts.listContacts(options)).map(
        ({ contact, archivedAt }) => ({
          ...contact,
          archivedAt,
        }),
      );
    }

    const firstPage = await fetchPage();
    return { columns, records: records(firstPage) };

    async function* records(
      initialPage: (ExportRecord & { entityId: string })[],
    ): AsyncGenerator<ExportRecord> {
      let rows = initialPage;
      for (;;) {
        for (const row of rows) yield Object.fromEntries(columns.map((key) => [key, row[key]]));
        if (rows.length < pageLimit) break;
        rows = await fetchPage(rows.at(-1)!.entityId);
      }
    }
  });
}
