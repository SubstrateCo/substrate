import { agentTriggers } from "@substrate/contracts/agents";

import { MemoryLoading } from "./agent-memory-view";
import { RoutineRowLoading } from "@/components/agent-work/routines/routine-row";
import { SubscriptionRowLoading } from "@/components/agent-work/subscriptions/subscription-row";
import { ConfigurationListLoading } from "@/components/agents/device/configuration-sections";
import { TriggersGroup } from "@/components/agents/run-settings/agent-run-settings-view";
import { SettingsList, SettingsRow } from "@/components/layout/settings-section";
import { Skeleton } from "@/components/ui/skeleton";
import type { AgentSettingsPage } from "@/lib/agent-work/agent-sections";

function GeneralLoading() {
  return (
    <div className="grid min-w-0 gap-4">
      <div className="grid gap-2">
        <span className="text-sm font-medium">Agent name</span>
        <Skeleton className="h-9 w-full" />
      </div>
      <div className="grid gap-2">
        <span className="text-sm font-medium">Model</span>
        <Skeleton className="h-14 w-full" />
      </div>
      <div className="grid gap-2">
        <span className="text-sm font-medium">Memory model</span>
        <Skeleton className="h-14 w-full" />
      </div>
      <div className="grid gap-2">
        <span className="text-sm font-medium">Additional instructions (optional)</span>
        <Skeleton className="h-32 w-full" />
      </div>
    </div>
  );
}

function RunningLoading() {
  return (
    <TriggersGroup>
      {Object.entries(agentTriggers).map(([kind, meta]) => (
        <SettingsRow
          key={kind}
          label={meta.title}
          description={meta.description}
          control={<Skeleton className="h-5 w-9" />}
        />
      ))}
    </TriggersGroup>
  );
}

export function AgentSettingsLoading({ page }: { page: AgentSettingsPage }) {
  return (
    <div role="status" aria-label="Loading agent settings">
      <div aria-hidden="true">
        <PageLoading page={page} />
      </div>
    </div>
  );
}

function PageLoading({ page }: { page: AgentSettingsPage }) {
  switch (page) {
    case "overview":
      return <GeneralLoading />;
    case "appearance":
      return <Skeleton className="h-40 w-full" />;
    case "memory":
      return <MemoryLoading />;
    case "running":
      return <RunningLoading />;
    case "routines":
      return (
        <SettingsList>
          <RoutineRowLoading />
          <RoutineRowLoading />
        </SettingsList>
      );
    case "subscriptions":
      return (
        <SettingsList>
          <SubscriptionRowLoading />
          <SubscriptionRowLoading />
        </SettingsList>
      );
    case "skills":
    case "mcps":
      return <ConfigurationListLoading section={page} />;
  }
}
