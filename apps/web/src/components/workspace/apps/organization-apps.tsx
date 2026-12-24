import { appEnabled, requiredAppsForEntityType, type AppId } from "@substrate/contracts/apps";

import { useQuery, useQueryClient } from "@tanstack/react-query";

import { useEffect, useState, type ReactNode } from "react";

import { AppsContext } from "./organization-apps-context";
import { TaskPreviewProvider } from "@/components/tasks/task-preview-provider";
import { organizationAppsOptions } from "@/queries/organizations/apps/apps";
import { clearAppData } from "@/queries/organizations/apps/cache";
import { FlagsContext, useWorkspaceFlags } from "@/queries/organizations/feature-flags";
import { useRealtimeLive } from "@/queries/realtime/health";

export function OrganizationAppsProvider({
  userId,
  organizationId,
  children,
}: {
  userId: string;
  organizationId?: string | null;
  children: ReactNode;
}) {
  const client = useQueryClient();
  const live = useRealtimeLive(organizationId);
  const flags = useWorkspaceFlags(organizationId, userId, live);
  const settings = useQuery(organizationAppsOptions(organizationId, userId, live));
  const signature = settings.data?.enabledApps.slice().sort().join(",");
  const [applied, setApplied] = useState(signature);
  const ready = !!settings.data && !settings.error && applied === signature;
  const enabled = (app: AppId) =>
    !!settings.data && ready && appEnabled(settings.data.enabledApps, app);
  useEffect(() => {
    if (signature === undefined || signature === applied) return;
    let active = true;
    const cleanup =
      applied === undefined ? Promise.resolve() : clearAppData(client, organizationId!, userId);
    void cleanup.then(() => {
      if (active) setApplied(signature);
    });
    return () => {
      active = false;
    };
  }, [applied, client, organizationId, signature, userId]);
  return (
    <AppsContext.Provider
      value={{
        ready,
        enabled,
        entityEnabled: (type) => requiredAppsForEntityType(type).every(enabled),
        error: settings.error,
        retry: () => void settings.refetch(),
      }}
    >
      <FlagsContext.Provider value={flags ?? {}}>
        <TaskPreviewProvider
          organizationId={organizationId ?? ""}
          userId={userId}
          enabled={!!organizationId && enabled("tasks")}
        >
          {children}
        </TaskPreviewProvider>
      </FlagsContext.Provider>
    </AppsContext.Provider>
  );
}
