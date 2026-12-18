import type { AccessDecision } from "@substrate/contracts/attention";

import { useSettlingMutation } from "../invalidation";
import { queryKeys } from "../keys";
import { decideAccessRequest } from "@/api/attention";

export function useAccessRequestDecision(userId: string, organizationId: string) {
  return useSettlingMutation(
    (input: { accessRequestId: string; decision: AccessDecision }) =>
      decideAccessRequest({ organizationId, ...input }),
    [
      { queryKey: queryKeys.attention(userId) },
      { queryKey: queryKeys.notifications(organizationId) },
    ],
    { errorMessage: "Couldn’t decide this access request." },
  );
}
