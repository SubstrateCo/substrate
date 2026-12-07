import type { InstallMarketplaceAgentInput } from "@substrate/contracts/agents/marketplace";
import { readResult } from "@substrate/contracts/http-result";

import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";

import { api } from "@/api/client";
import { harnessBridge } from "@/lib/desktop/bridges";
import { invalidateAgents } from "@/queries/agents/mutations";
import { queryKeys } from "@/queries/keys";

export const marketplaceOptions = (userId: string, organizationId: string) =>
  queryOptions({
    queryKey: [...queryKeys.agents(userId), organizationId, "marketplace"],
    queryFn: ({ signal }) => readResult(api.agents.marketplace.$get({}, { init: { signal } })),
    staleTime: Infinity,
  });

export function useMarketplaceActions(userId: string) {
  const client = useQueryClient();
  return {
    install: useMutation({
      mutationFn: (json: InstallMarketplaceAgentInput) =>
        readResult(api.agents.marketplace.install.$post({ json })),
      onSuccess: () => invalidateAgents(client, userId),
    }),
    prepare: useMutation({
      mutationFn: async (agentId: string) => {
        const bridge = harnessBridge();
        if (!bridge) throw new Error("Finish setup on this agent's home desktop.");
        await bridge.synchronize();
        await bridge.prepareMarketplace({ agentId });
      },
      onSettled: () => invalidateAgents(client, userId),
    }),
  };
}
