import { createContext, useContext } from "react";

import type { createSheetCoordinator } from "./sheet-coordinator";

export const WorkspaceSheetsContext = createContext<{
  sheets: ReturnType<typeof createSheetCoordinator>;
  container: HTMLDivElement | null;
  setContainer: (container: HTMLDivElement | null) => void;
  back?: () => void;
} | null>(null);

export function useWorkspaceSheets() {
  return useContext(WorkspaceSheetsContext);
}
