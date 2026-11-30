import { useMutation, useQueryClient } from "@tanstack/react-query";

import { invalidateRecord } from "./invalidation";
import { changeRecordLink } from "@/api/context/links";

export function useRecordLinkMutation(organizationId: string, entityId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ otherEntityId, remove }: { otherEntityId: string; remove: boolean }) =>
      changeRecordLink({ data: { organizationId, entityId, otherEntityId } }, remove),
    onSuccess: async (result) => {
      await Promise.all([
        invalidateRecord(client, organizationId, result.entityType, result.entityId, [
          "related",
          "activity",
        ]),
        invalidateRecord(client, organizationId, result.otherEntityType, result.otherEntityId, [
          "related",
          "activity",
        ]),
      ]);
    },
  });
}
