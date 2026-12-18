import { invalidateCompanyWrite, invalidateContactWrite } from "../contacts/mutations";
import { invalidateCrmWrite } from "../crm/mutations";
import { useInvalidatingMutation } from "../invalidation";
import { mutateCompany, mutateContact } from "@/api/contacts/requests";
import { mutateCrm } from "@/api/crm/requests";

export function useArchiveRecord(organizationId: string, kind: "contacts" | "companies" | "deals") {
  const archiveInput = (record: { entityId: string; archived: boolean }) => ({
    action: "archive" as const,
    organizationId,
    ...record,
  });
  return useInvalidatingMutation(
    async (record: { entityId: string; archived: boolean }) => {
      const data = archiveInput(record);
      if (kind === "contacts") await mutateContact({ data });
      else if (kind === "companies") await mutateCompany({ data });
      else await mutateCrm({ data });
    },
    (client, _result, record) => {
      const data = archiveInput(record);
      if (kind === "contacts") return invalidateContactWrite(client, organizationId, data);
      if (kind === "companies") return invalidateCompanyWrite(client, organizationId, data);
      return invalidateCrmWrite(client, organizationId, data);
    },
  );
}
