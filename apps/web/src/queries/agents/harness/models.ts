import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { queryOptions } from "@tanstack/react-query";

import { queryKeys } from "../../keys";
import { requireDevice } from "@/api/device/runtime";

// Listing models starts the native CLI, which takes seconds, and model lists rarely change.
export const harnessModelsQueryOptions = (
  userId: string,
  organizationId: string,
  harness: HarnessKind,
  agentId?: string,
  deviceId?: string,
) =>
  queryOptions({
    queryKey: queryKeys.harnessModels(userId, organizationId, harness, agentId, deviceId),
    staleTime: (query) =>
      Math.max(
        0,
        Math.min(
          5 * 60_000,
          5 * 60_000 -
            (query.state.dataUpdatedAt -
              (query.state.data?.checkedAt ?? query.state.dataUpdatedAt)),
        ),
      ),
    gcTime: 30 * 60_000,
    retry: false,
    queryFn: () => {
      const { client } = requireDevice(organizationId, deviceId, agentId).connection;
      return client.harnessModels({ organizationId, harness, agentId });
    },
  });
