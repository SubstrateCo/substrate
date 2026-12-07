import { isOptionalApp, type AppId } from "@substrate/contracts/apps";

import type { ReactNode } from "react";

import { ScreenHeader, WorkspaceScreen } from "./screen";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import { appLabel } from "@/features/workspace/apps";
import { useWorkspaceApps } from "@/features/workspace/use-workspace-apps";
import type { QueryScope } from "@/queries/keys";
import { router } from "expo-router";
import { Blocks } from "lucide-react-native";

/** Shows an optional app only while the workspace has it on, as the web's app gate does. */
export function AppAvailability({
  app,
  scope,
  children,
}: {
  app: AppId;
  scope: QueryScope;
  children: ReactNode;
}) {
  const apps = useWorkspaceApps(scope);
  if (!isOptionalApp(app) || apps.enabled(app)) return children;
  const label = appLabel(app);
  let body;
  if (apps.query.isPending) body = <LoadingRows label="Loading available apps" />;
  else if (apps.query.isError)
    body = (
      <ErrorState
        error={apps.query.error}
        noun="available apps"
        onRetry={() => void apps.query.refetch()}
      />
    );
  else
    body = (
      <EmptyState
        icon={Blocks}
        title={`${label} is disabled`}
        description="This workspace app is disabled. Existing data is preserved. An owner or admin can enable it for everyone in Apps settings."
        action={
          <Button variant="outline" onPress={() => router.navigate("/settings/organization/apps")}>
            <Text>View apps</Text>
          </Button>
        }
      />
    );
  return (
    <WorkspaceScreen testID="app-unavailable">
      <ScreenHeader title={label} />
      {body}
    </WorkspaceScreen>
  );
}
