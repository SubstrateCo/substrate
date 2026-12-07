import type { AppId } from "@substrate/contracts/apps";

import { useQuery } from "@tanstack/react-query";

import { isAppOn } from "./apps";
import type { QueryScope } from "@/queries/keys";
import { workspaceAppsOptions } from "@/queries/workspace/options";

/** The workspace's enabled apps. `enabled` is false for optional apps until the settings load. */
export function useWorkspaceApps(scope: QueryScope) {
  const query = useQuery(workspaceAppsOptions(scope));
  const enabledApps = query.data?.enabledApps;
  return {
    query,
    enabledApps,
    enabled: (app: AppId) => !!enabledApps && isAppOn(enabledApps, app),
  };
}
