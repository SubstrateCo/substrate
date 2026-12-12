import type { AgentRunSettings } from "@substrate/contracts/agents";

import { useQuery } from "@tanstack/react-query";

import { createContext, useContext, type ReactNode } from "react";

import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { agentCatalogQueryOptions } from "@/queries/agents/catalog";

const SourceSettings = createContext<AgentRunSettings | undefined>(undefined);

export function SourceWarnings({ agentId, children }: { agentId: string; children: ReactNode }) {
  const { userId } = useWorkspaceScope();
  const catalog = useQuery(agentCatalogQueryOptions(userId));
  const settings = catalog.data?.runSettings.find((row) => row.agentId === agentId);
  return <SourceSettings value={settings}>{children}</SourceSettings>;
}

export function SourceWarning({
  source,
}: {
  source: "schedule" | "watch" | "follow" | "instruction";
}) {
  const settings = useContext(SourceSettings);
  if (!settings) return null;
  const { activity, homeDevice } = settings;
  const messages: string[] = [];
  if (source === "watch" && activity !== "proactive")
    messages.push("This watch won’t start work unless you choose Proactive in Running.");
  else if (activity === "request")
    messages.push(
      `On request holds this ${source}. Choose Assigned work or Proactive in Running to let it run.`,
    );
  if (homeDevice?.backgroundPaused)
    messages.push(`Background activity is paused on ${homeDevice.name}. Resume it in Running.`);
  return messages.length ? (
    <p className="text-sm text-muted-foreground">{messages.join(" ")}</p>
  ) : null;
}
