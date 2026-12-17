import { queryOptions } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import {
  listBlueprintConnections,
  type BlueprintManagedConnectionsPort,
} from "@/lib/agents/blueprint-connections";
import type { McpConnectionsController } from "@/lib/desktop/agents/mcp-connections";

export const marketplaceConnectionsOptions = (
  userId: string,
  organizationId: string,
  managedUpdatedAt: number,
  desktopUpdatedAt: number,
  managed: BlueprintManagedConnectionsPort,
  desktop: Pick<McpConnectionsController, "list" | "test"> | undefined,
) =>
  // oxlint-disable-next-line @tanstack/query/exhaustive-deps -- Ports read the scoped source snapshots identified by their update times.
  queryOptions({
    queryKey: queryKeys.marketplaceConnections(
      userId,
      organizationId,
      managedUpdatedAt,
      desktopUpdatedAt,
    ),
    queryFn: () => listBlueprintConnections(managed, desktop),
    meta: { refreshError: "Couldn't refresh compatible connections." },
  });
