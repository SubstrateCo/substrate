import { invalidateCompanyWrite, invalidateContactWrite } from "../contacts/mutations";
import { useInvalidatingMutation } from "../invalidation";
import { invalidateTableViews } from "../targets";
import { mutateCompany, mutateContact } from "@/api/contacts/requests";
import { archiveTable } from "@/api/tables/requests";

export function useArchiveRecord(
  organizationId: string,
  kind: "contacts" | "companies" | "tables",
) {
  const archiveInput = (record: { entityId: string; archived: boolean }) => ({
    action: "archive" as const,
    organizationId,
    ...record,
  });
  return useInvalidatingMutation(
    async (record: { entityId: string; archived: boolean }) => {
      const data = archiveInput(record);
      if (kind === "tables")
        return archiveTable({
          data: { organizationId, tableId: record.entityId, archived: record.archived },
        });
      if (kind === "contacts") await mutateContact({ data });
      else await mutateCompany({ data });
    },
    (client, _result, record) => {
      const data = archiveInput(record);
      if (kind === "tables") return invalidateTableViews(client, organizationId, record.entityId);
      if (kind === "contacts") return invalidateContactWrite(client, organizationId, data);
      return invalidateCompanyWrite(client, organizationId, data);
    },
  );
}
