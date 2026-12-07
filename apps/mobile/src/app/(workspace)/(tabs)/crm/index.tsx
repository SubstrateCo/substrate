import { CrmApp } from "@/components/crm/crm-app";
import { WorkspaceScreen } from "@/components/workspace/screen";
import { useWorkspace } from "@/features/workspace/context";
import { useWorkspaceNavigation } from "@/features/workspace/use-workspace-navigation";

export default function CrmRouteScreen() {
  const { organizationId } = useWorkspace();
  const navigation = useWorkspaceNavigation();
  return (
    <WorkspaceScreen>
      <CrmApp organizationId={organizationId} onOpenRecord={navigation.openRecord} />
    </WorkspaceScreen>
  );
}
