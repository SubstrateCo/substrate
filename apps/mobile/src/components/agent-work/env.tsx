import { createContext, useContext, type ReactNode } from "react";

import type { WorkLink } from "@/features/agent-work/links";
import type { QueryScope } from "@/queries/keys";

/**
 * What agent-work views need from the screen that shows them: the owner's scope and how to open
 * links, an agent's page or its settings. Sheets render in a portal, which loses React context, so
 * a sheet provides it again from the values its declarer read.
 */
export type AgentWorkEnv = {
  scope: QueryScope;
  openLink: (link: WorkLink) => void;
  openAgent: (agentId: string, target?: { turnId?: string; view?: "work" | "messages" }) => void;
  openAgentSettings: (agentId: string, page: "running") => void;
  openNeedsYou: (attentionId?: string) => void;
};

const Context = createContext<AgentWorkEnv | null>(null);

export function AgentWorkEnvProvider({
  value,
  children,
}: {
  value: AgentWorkEnv;
  children: ReactNode;
}) {
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useAgentWorkEnv() {
  const env = useContext(Context);
  if (!env) throw new Error("Agent work views must render inside <AgentWorkEnvProvider>.");
  return env;
}
