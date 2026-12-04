import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { queryOptions } from "@tanstack/react-query";

import { queryKeys } from "../../keys";
import { withHarnessSession } from "@/lib/desktop/bridges";

// Listing models starts the native CLI, which takes seconds, and model lists rarely change.
export const harnessModelsQueryOptions = (
  userId: string,
  organizationId: string,
  harness: HarnessKind,
  agentId?: string,
) =>
  queryOptions({
    queryKey: queryKeys.harnessModels(userId, organizationId, harness, agentId),
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
    retry: false,
    queryFn: () =>
      withHarnessSession(organizationId, (bridge) => bridge.listModels({ harness, agentId })),
  });
