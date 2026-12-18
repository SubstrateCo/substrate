import type { CompanyWrite, ContactWrite } from "@substrate/contracts/contacts/input";

import type { QueryClient } from "@tanstack/react-query";

import { useInvalidatingMutation } from "../invalidation";
import { invalidateRecord } from "../records/invalidation";
import { recordListKey } from "../records/keys";
import { invalidateTargets, searchTargets } from "../targets";
import { mutateCompany, mutateContact } from "@/api/contacts/requests";

export function invalidateContactWrite(
  client: QueryClient,
  organizationId: string,
  data: ContactWrite,
) {
  if (data.action === "createContact")
    return invalidateTargets(client, [
      { queryKey: recordListKey(organizationId, "contact") },
      ...searchTargets(organizationId),
    ]);
  const entityId = "entityId" in data ? data.entityId : data.contactEntityId;
  const relationship = data.action === "setAffiliation" || data.action === "removeAffiliation";
  return invalidateRecord(
    client,
    organizationId,
    "contact",
    entityId,
    relationship || data.action === "archive" ? undefined : ["detail", "activity"],
  );
}

export function invalidateCompanyWrite(
  client: QueryClient,
  organizationId: string,
  data: CompanyWrite,
) {
  if (data.action === "createCompany")
    return invalidateTargets(client, [
      { queryKey: recordListKey(organizationId, "company") },
      ...searchTargets(organizationId),
    ]);
  return invalidateRecord(
    client,
    organizationId,
    "company",
    data.entityId,
    data.action === "updateCompany" ? ["detail", "activity"] : undefined,
  );
}

export function useContactMutation(organizationId: string) {
  return useInvalidatingMutation(
    (data: ContactWrite) => mutateContact({ data }),
    (client, _result, data) => invalidateContactWrite(client, organizationId, data),
  );
}

export function useCompanyMutation(organizationId: string) {
  return useInvalidatingMutation(
    (data: CompanyWrite) => mutateCompany({ data }),
    (client, _result, data) => invalidateCompanyWrite(client, organizationId, data),
  );
}
