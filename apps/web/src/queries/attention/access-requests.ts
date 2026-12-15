import type { AccessDecision } from "@substrate/contracts/attention";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { decideAccessRequest } from "@/api/attention";

export function useAccessRequestDecision(userId: string, organizationId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: { accessRequestId: string; decision: AccessDecision }) =>
      decideAccessRequest({ organizationId, ...input }),
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.attention(userId) }),
        client.invalidateQueries({ queryKey: queryKeys.notifications(organizationId) }),
      ]),
  });
}
