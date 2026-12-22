import type { ContactRecordWrite } from "@substrate/contracts/contacts/records";

import type { QueryClient } from "@tanstack/react-query";

import { useInvalidatingMutation } from "../invalidation";
import { queryKeys } from "../keys";
import { domainTargets, invalidateTargets } from "../targets";
import { followUpsOptions } from "./options";
import { createFollowUp } from "@/api/contacts/requests";

export function invalidateContactRecordWrite(
  client: QueryClient,
  organizationId: string,
  data: ContactRecordWrite,
) {
  return invalidateTargets(client, [
    { queryKey: followUpsOptions(organizationId, data.entityId).queryKey },
    { queryKey: queryKeys.activity(organizationId, data.entityId) },
    { queryKey: queryKeys.related(organizationId, data.entityId) },
    ...domainTargets("tasks", organizationId, undefined, undefined, {
      projectId: data.projectEntityId,
    }),
  ]);
}

export function useContactRecordMutation(organizationId: string) {
  return useInvalidatingMutation(
    (data: ContactRecordWrite) => createFollowUp({ data }),
    (client, _result, data) => invalidateContactRecordWrite(client, organizationId, data),
  );
}
