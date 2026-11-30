import type { CompanyWrite, ContactWrite } from "@substrate/contracts/contacts/input";
import type { InteractionWrite } from "@substrate/contracts/context/interactions";
import type { CrmExport } from "@substrate/contracts/crm/export";
import type { CrmWrite } from "@substrate/contracts/crm/input";
import type { EntityType } from "@substrate/contracts/records";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { invalidateRecord, invalidateRecordWrite } from "./invalidation";
import { mutateCompany, mutateContact } from "@/api/contacts/requests";
import { mutateInteraction } from "@/api/context/interactions";
import { mutateCrm } from "@/api/crm/requests";

export type RecordWrite = CompanyWrite | ContactWrite | CrmWrite | InteractionWrite;

export function useRecordMutation(organizationId: string, kind: CrmExport["kind"]) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (data: RecordWrite) => {
      switch (data.action) {
        case "createContact":
        case "updateContact":
        case "addIdentifier":
        case "updateIdentifier":
        case "removeIdentifier":
        case "addAddress":
        case "updateAddress":
        case "removeAddress":
        case "addUrl":
        case "updateUrl":
        case "removeUrl":
        case "setAffiliation":
        case "removeAffiliation":
          return mutateContact({ data });
        case "createCompany":
        case "updateCompany":
          return mutateCompany({ data });
        case "createInteraction":
        case "updateInteraction":
        case "deleteInteraction":
        case "publishInteraction":
          return mutateInteraction({ data });
        case "archive":
          if (kind === "contacts") return mutateContact({ data });
          if (kind === "companies") return mutateCompany({ data });
          return mutateCrm({ data });
        case "assignOwner":
        case "configureStages":
        case "createDeal":
        case "createFollowUp":
        case "revoke":
        case "share":
        case "transitionDeal":
        case "updateDeal":
        case "updateSettings":
          return mutateCrm({ data });
      }
    },
    onSuccess: (_result, data) => {
      let entityId: string | undefined;
      if ("entityId" in data) entityId = data.entityId;
      else if ("contactEntityId" in data && !data.action.includes("Interaction"))
        entityId = data.contactEntityId;
      if (!entityId) return invalidateRecordWrite(client, organizationId);
      let entityType: EntityType = "deal";
      if (data.action.includes("Interaction")) entityType = "contact_interaction";
      else if (kind === "contacts") entityType = "contact";
      else if (kind === "companies") entityType = "company";
      return invalidateRecord(client, organizationId, entityType, entityId);
    },
  });
}
