import { partialMatchKey, useQuery, useQueryClient } from "@tanstack/react-query";

import { useEffect, useRef } from "react";

import { queryKeys, type QueryScope } from "@/queries/keys";
import { workspaceAppsOptions } from "@/queries/workspace/options";

/**
 * When an app is turned off while the workspace is open, drops the workspace's cached data, as the
 * web's `OrganizationAppsProvider` clears app data, so no screen keeps showing records from an
 * app the workspace no longer has. The app settings themselves stay.
 */
export function useAppDataReset(scope: QueryScope) {
  const client = useQueryClient();
  const apps = useQuery(workspaceAppsOptions(scope));
  const enabled = apps.data?.enabledApps.slice().sort().join(",");
  const previous = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (enabled === undefined) return;
    const before = previous.current;
    previous.current = enabled;
    if (before === undefined) return;
    const removed = before.split(",").some((app) => !enabled.split(",").includes(app));
    if (!removed) return;
    const keep = queryKeys.apps(scope);
    const filters = {
      predicate: (query: { queryKey: readonly unknown[] }) =>
        partialMatchKey(query.queryKey, queryKeys.workspace(scope)) &&
        !partialMatchKey(query.queryKey, keep),
    };
    void client.cancelQueries(filters).then(() => client.removeQueries(filters));
  }, [client, enabled, scope]);
}
