import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useResourceAccess } from "@/queries/resource-access";

export function useGeneralAccess(entityId: string) {
  const { organizationId } = useWorkspaceScope();
  return useResourceAccess(organizationId, entityId);
}
