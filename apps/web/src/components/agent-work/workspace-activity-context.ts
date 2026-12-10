import { createContext, type Dispatch, type SetStateAction } from "react";

import type { HeaderAgentActivity } from "./conversation/header-activity";

export const WorkspaceActivityContext = createContext<Dispatch<
  SetStateAction<readonly HeaderAgentActivity[]>
> | null>(null);
