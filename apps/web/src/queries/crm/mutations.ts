import type { CrmWrite } from "@substrate/contracts/crm/input";

import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { invalidateRecord, invalidateRecordWrite } from "../records/invalidation";
import { domainTargets, invalidateTargets } from "../targets";
import { crmGrantsOptions } from "./management";
import { crmSettingsOptions, followUpsOptions, pipelineOptions } from "./options";
import { mutateCrm } from "@/api/crm/requests";

/**
 * Refreshes what a CRM write changed. Sharing and owner changes touch one deal: its views, and for
 * sharing its access list. A follow-up adds a task to a project and to its source record; settings
 * and stages change only their own views. A new deal can change its company and contacts.
 */
export function invalidateCrmWrite(client: QueryClient, organizationId: string, data: CrmWrite) {
  switch (data.action) {
    case "share":
    case "revoke":
      return Promise.all([
        invalidateTargets(client, [
          { queryKey: crmGrantsOptions(organizationId, data.entityId).queryKey },
        ]),
        invalidateRecord(client, organizationId, "deal", data.entityId, ["detail", "activity"]),
      ]);
    // A deal write changes the deal, its history and its links; its discussion and files stay.
    case "assignOwner":
    case "updateDeal":
    case "transitionDeal":
    case "archive":
      return invalidateRecord(client, organizationId, "deal", data.entityId, [
        "detail",
        "activity",
        "related",
      ]);
    case "createFollowUp":
      return invalidateTargets(client, [
        { queryKey: followUpsOptions(organizationId, data.entityId).queryKey },
        { queryKey: queryKeys.activity(organizationId, data.entityId) },
        { queryKey: queryKeys.related(organizationId, data.entityId) },
        ...domainTargets("tasks", organizationId, undefined, undefined, {
          projectId: data.projectEntityId,
        }),
      ]);
    case "updateSettings":
      return invalidateTargets(client, [{ queryKey: crmSettingsOptions(organizationId).queryKey }]);
    case "configureStages":
      return invalidateTargets(client, [{ queryKey: pipelineOptions(organizationId).queryKey }]);
    case "createDeal":
      return invalidateRecordWrite(client, organizationId);
  }
}

export function useCrmMutation(organizationId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (data: CrmWrite) => mutateCrm({ data }),
    onSuccess: (_result, data) => invalidateCrmWrite(client, organizationId, data),
  });
}
