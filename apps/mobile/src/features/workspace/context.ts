import { createContext, useContext } from "react";

import type { QueryScope } from "@/queries/keys";

export type Workspace = QueryScope & { name: string };

export const WorkspaceContext = createContext<Workspace | null>(null);

/**
 * The signed-in person and the active workspace. Every route inside the workspace group has them:
 * its layout renders routes only after the session, email and workspace checks pass.
 */
export function useWorkspace(): Workspace {
  const workspace = useContext(WorkspaceContext);
  if (!workspace) throw new Error("useWorkspace needs a route inside the workspace group.");
  return workspace;
}
