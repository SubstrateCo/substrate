import type { LabelMutation } from "@substrate/contracts/labels";

import { useQuery } from "@tanstack/react-query";

import { useInvalidatingMutation } from "./invalidation";
import { queryKeys } from "./keys";
import { invalidateTargets, labelTargets } from "./targets";
import { listLabels, mutateLabel } from "@/api/labels";

export function useLabels(organizationId: string) {
  return useQuery({
    queryKey: queryKeys.labels(organizationId),
    queryFn: ({ signal }) => listLabels({ data: { organizationId }, signal }),
  });
}

export function useLabelMutation(organizationId: string) {
  return useInvalidatingMutation(
    async (input: LabelMutation) => {
      const { id } = await mutateLabel({ data: { ...input, organizationId } });
      return { id };
    },
    (client, _result, input) =>
      invalidateTargets(
        client,
        input.action === "create"
          ? [{ queryKey: queryKeys.labels(organizationId) }]
          : labelTargets(organizationId, input.action === "assign" ? input.recordId : undefined),
      ),
    { errorMessage: "Couldn’t save label changes. Please try again." },
  );
}
