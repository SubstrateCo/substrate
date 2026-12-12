import { createContext, type Dispatch, type RefCallback, type SetStateAction } from "react";

import type { HeaderAgentActivity } from "./conversation/header-activity";

export const MobileActivityTargets = createContext<Record<
  "conversation" | "thread",
  RefCallback<HTMLDivElement>
> | null>(null);

export const WorkspaceActivityContext = createContext<Dispatch<
  SetStateAction<readonly HeaderAgentActivity[]>
> | null>(null);
