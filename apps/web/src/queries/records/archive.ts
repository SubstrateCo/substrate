import { invalidateCompanyWrite, invalidateContactWrite } from "../contacts/mutations";
import { useInvalidatingMutation } from "../invalidation";
import { mutateCompany, mutateContact } from "@/api/contacts/requests";

export function useArchiveRecord(organizationId: string, kind: "contacts" | "companies") {
  const archiveInput = (record: { entityId: string; archived: boolean }) => ({
    action: "archive" as const,
    organizationId,
    ...record,
  });
  return useInvalidatingMutation(
    async (record: { entityId: string; archived: boolean }) => {
      const data = archiveInput(record);
      if (kind === "contacts") await mutateContact({ data });
      else await mutateCompany({ data });
    },
    (client, _result, record) => {
      const data = archiveInput(record);
      if (kind === "contacts") return invalidateContactWrite(client, organizationId, data);
      return invalidateCompanyWrite(client, organizationId, data);
    },
  );
}
