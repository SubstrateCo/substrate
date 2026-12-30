import type { ContactsExport } from "@substrate/contracts/contacts/records";

import type { ExportRecord } from "../../shared/export/types";
import type { WorkspaceScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";
import { Effect, Option, Stream } from "effect";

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
    return { columns, records: records() };

    async function* records(): AsyncGenerator<ExportRecord> {
      const seen = new Set<string>();
      const pages = Stream.paginate<string | undefined, ExportRecord, unknown>(
        undefined,
        Effect.fnUntraced(function* (afterEntityId: string | undefined) {
          const rows =
            afterEntityId === undefined
              ? firstPage
              : yield* Effect.tryPromise({
                  try: () => fetchPage(afterEntityId),
                  catch: (error) => error,
                });
          if (rows.length < pageLimit) return [rows, Option.none()] as const;
          const next = rows.at(-1)?.entityId;
          if (!next || seen.has(next))
            return yield* Effect.fail(new Error("Invalid contact export cursor."));
          seen.add(next);
          return [rows, Option.some(next)] as const;
        }),
      );
      for await (const row of Stream.toAsyncIterable(pages))
        yield Object.fromEntries(columns.map((key) => [key, row[key]]));
    }
  });
}
