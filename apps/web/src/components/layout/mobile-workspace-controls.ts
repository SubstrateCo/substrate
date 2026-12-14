import { createContext, type ReactNode } from "react";

export const MobileWorkspaceControls = createContext<{ search: ReactNode; switcher: ReactNode }>({
  search: null,
  switcher: null,
});
