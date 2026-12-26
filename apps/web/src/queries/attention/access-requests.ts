import type { AccessDecision } from "@substrate/contracts/attention";
import { readResult } from "@substrate/contracts/http-result";

import { useSettlingMutation } from "../invalidation";
import { queryKeys } from "../keys";
import { api } from "@/api/client";

export function useAccessRequestDecision(userId: string, organizationId: string) {
  return useSettlingMutation(
    (input: { accessRequestId: string; decision: AccessDecision }) =>
      readResult(
        api.attention["access-requests"].decide.$post({ json: { organizationId, ...input } }),
      ),
    [
      { queryKey: queryKeys.attention(userId) },
      { queryKey: queryKeys.notifications(organizationId) },
    ],
    { errorMessage: "Couldn’t decide this access request." },
  );
}
