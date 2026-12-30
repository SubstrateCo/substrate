import { ApiError } from "@substrate/contracts/http-result";
import type { OperatorBillingAction } from "@substrate/contracts/operator";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { compOrganization, uncompOrganization } from "@/api/operator";
import { operatorKeys, operatorQuery, organizationQuery } from "@/queries/operator/queries";

type BillingChange = Parameters<typeof compOrganization>[1] & {
  action: OperatorBillingAction;
  organizationId: string;
};

export function useBillingChange(onSaved: () => void) {
  const client = useQueryClient();
  return useMutation({
    onMutate: ({ expectedUserId, organizationId }) => {
      const key = organizationQuery(expectedUserId, organizationId).queryKey;
      return { key, before: client.getQueryState(key) };
    },
    mutationFn: ({ action, organizationId, expectedUserId, note, until }: BillingChange) =>
      action === "comp"
        ? compOrganization(organizationId, { expectedUserId, until, note })
        : uncompOrganization(organizationId, { expectedUserId, note }),
    onError: async (error, { expectedUserId }) => {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403))
        await client.invalidateQueries({ queryKey: operatorKeys.identity(expectedUserId) });
    },
    onSuccess: async (updated, { expectedUserId, organizationId }, { key, before }) => {
      onSaved();
      // The server checks access before the transaction, not when it returns detail.
      const identity = operatorQuery(expectedUserId).queryKey;
      await client.invalidateQueries({ queryKey: identity });
      const access = client.getQueryState(identity);
      const verified =
        access?.status === "success" &&
        !access.isInvalidated &&
        access.data?.user.id === expectedUserId &&
        access.data.mfaVerified;
      const refetchType = verified ? "active" : "none";
      const directory = client.invalidateQueries({
        queryKey: operatorKeys.lookups(expectedUserId),
        refetchType,
      });
      // Compare the entire query state: equal data can hide a completed refresh.
      const settled =
        before?.status === "success" && before.fetchStatus === "idle" && !before.isInvalidated;
      const unchanged = settled && before === client.getQueryState(key);
      if (verified && unchanged && updated.organization.id === organizationId) {
        client.setQueryData(key, updated);
      } else {
        await client.invalidateQueries({ queryKey: key, refetchType });
      }
      await directory;
    },
  });
}
