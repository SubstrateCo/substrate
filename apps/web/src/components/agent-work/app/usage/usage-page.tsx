import type { AgentConfiguration } from "@substrate/contracts/agents";

import { useState } from "react";

import { UsageLimits, type LimitsSource } from "./usage-limits";
import { UsageOverview } from "./usage-overview";
import type { UsageDays, UsageFilters, UsageGroupBy, UsageMode } from "./usage-summary";
import { PageBody, PageTabBar } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { PageMobileBackButton } from "@/components/layout/page-layout/page-mobile-back-button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useDeviceTarget } from "@/queries/device/hooks";

export function UsagePage({
  agents,
  initialAgentId,
  limits,
}: {
  agents: AgentConfiguration[];
  initialAgentId?: string;
  limits: LimitsSource;
}) {
  const { organizationId } = useWorkspaceScope();
  const target = useDeviceTarget(organizationId, undefined, initialAgentId);
  const targetId = target.kind === "device" ? target.device.deviceId : undefined;
  const [days, setDays] = useState<UsageDays>(7);
  const [mode, setMode] = useState<UsageMode>("costUsd");
  const [groupBy, setGroupBy] = useState<UsageGroupBy>("model");
  const [modelColors, setModelColors] = useState(() => new Map<string, string>());
  const [deviceColors, setDeviceColors] = useState(() => new Map<string, string>());
  const [filters, setFilters] = useState<UsageFilters>(() =>
    initialAgentId ? { agent: { operator: "is", values: [initialAgentId] } } : {},
  );

  return (
    <Tabs defaultValue="overview" variant="line" layout="fill" contentLayout="column">
      <PageHeader
        variant="page"
        title="Usage"
        bordered={false}
        leading={<PageMobileBackButton label="Back to agents" />}
      />
      <PageTabBar>
        <TabsList aria-label="Usage view">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="limits">Limits</TabsTrigger>
        </TabsList>
      </PageTabBar>
      <TabsContent value="overview">
        <PageBody width="reading" scroll="content">
          <UsageOverview
            agents={agents}
            deviceId={targetId}
            initialAgentId={initialAgentId}
            days={days}
            mode={mode}
            groupBy={groupBy}
            filters={filters}
            modelColors={modelColors}
            deviceColors={deviceColors}
            onColorsChange={setModelColors}
            onDeviceColorsChange={setDeviceColors}
            onDaysChange={setDays}
            onModeChange={setMode}
            onGroupByChange={setGroupBy}
            onFiltersChange={setFilters}
          />
        </PageBody>
      </TabsContent>
      <TabsContent value="limits">
        <PageBody width="reading">
          <UsageLimits
            agents={agents}
            {...limits}
            deviceFilter={filters.device}
            onDeviceFilterChange={(device) =>
              setFilters((current) => {
                if (!device?.values.length) {
                  const { device: _removed, ...rest } = current;
                  return rest;
                }
                return { ...current, device };
              })
            }
          />
        </PageBody>
      </TabsContent>
    </Tabs>
  );
}
