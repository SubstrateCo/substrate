import { getRouteApi } from "@tanstack/react-router";

import { createContext, useContext } from "react";

const workspaceRoute = getRouteApi("/_authenticated/_frame/_workspace");
export const WorkspaceScopeContext = createContext<{
  organizationId: string;
  userId: string;
} | null>(null);

export function useWorkspaceScope() {
  const scope = useContext(WorkspaceScopeContext);
  const match = workspaceRoute.useMatch({ shouldThrow: false });
  if (scope) return scope;
  if (!match) throw new Error("Workspace scope is unavailable.");
  const { organizationId, userId } = match.context;
  return { organizationId, userId };
}
