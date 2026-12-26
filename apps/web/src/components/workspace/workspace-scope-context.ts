import type { WorkspaceIdentity } from "@substrate/contracts/workspace";

import { createContext, useContext } from "react";

export const WorkspaceScopeContext = createContext<WorkspaceIdentity | null>(null);

export function useWorkspaceScope(): WorkspaceIdentity {
  const scope = useContext(WorkspaceScopeContext);
  if (!scope) throw new Error("Workspace scope is unavailable.");
  return scope;
}
