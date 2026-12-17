import { useMutation, useQueryClient } from "@tanstack/react-query";

import { invalidateCompanyWrite, invalidateContactWrite } from "../contacts/mutations";
import { invalidateCrmWrite } from "../crm/mutations";
import { mutateCompany, mutateContact } from "@/api/contacts/requests";
import { mutateCrm } from "@/api/crm/requests";

export function useArchiveRecord(organizationId: string, kind: "contacts" | "companies" | "deals") {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (record: { entityId: string; archived: boolean }) => {
      const data = { action: "archive" as const, organizationId, ...record };
      if (kind === "contacts") await mutateContact({ data });
      else if (kind === "companies") await mutateCompany({ data });
      else await mutateCrm({ data });
    },
    onSuccess: (_result, record) => {
      const data = { action: "archive" as const, organizationId, ...record };
      if (kind === "contacts") return invalidateContactWrite(client, organizationId, data);
      if (kind === "companies") return invalidateCompanyWrite(client, organizationId, data);
      return invalidateCrmWrite(client, organizationId, data);
    },
  });
}
