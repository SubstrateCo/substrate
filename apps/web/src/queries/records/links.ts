import { useInvalidatingMutation } from "../invalidation";
import { invalidateRecord } from "./invalidation";
import { changeRecordLink } from "@/api/context/links";

export function useRecordLinkMutation(organizationId: string, entityId: string) {
  return useInvalidatingMutation(
    ({ otherEntityId, remove }: { otherEntityId: string; remove: boolean }) =>
      changeRecordLink({ data: { organizationId, entityId, otherEntityId } }, remove),
    (client, result) =>
      Promise.all([
        invalidateRecord(client, organizationId, result.entityType, result.entityId, [
          "related",
          "activity",
        ]),
        invalidateRecord(client, organizationId, result.otherEntityType, result.otherEntityId, [
          "related",
          "activity",
        ]),
      ]),
  );
}
