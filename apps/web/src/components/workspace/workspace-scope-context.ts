import { createContext, useContext } from "react";

export type WorkspaceScope = {
  organizationId: string;
  userId: string;
};

export const WorkspaceScopeContext = createContext<WorkspaceScope | null>(null);

export function useWorkspaceScope(): WorkspaceScope {
  const scope = useContext(WorkspaceScopeContext);
  if (!scope) throw new Error("Workspace scope is unavailable.");
  return scope;
}
