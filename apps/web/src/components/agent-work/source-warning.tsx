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
  const device = settings?.homeDevice;
  if (!device?.backgroundPaused) return null;
  return (
    <p className="text-sm text-muted-foreground">
      Background activity is paused on {device.name}. Resume it in Running to start this {source}.
    </p>
  );
}
