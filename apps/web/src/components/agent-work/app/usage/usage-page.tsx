import type { AgentConfiguration } from "@substrate/contracts/agents";

import { useState } from "react";

import { UsageLimits, type LimitsSource } from "./usage-limits";
import { UsageOverview } from "./usage-overview";
import type { UsageDays, UsageFilters, UsageMode } from "./usage-summary";
import { DevicePicker } from "@/components/devices/device-picker";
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
  const [modelColors, setModelColors] = useState(() => new Map<string, string>());
  const [filters, setFilters] = useState<UsageFilters>(() =>
    initialAgentId ? { agent: { operator: "is", values: [initialAgentId] } } : {},
  );

  return (
    <Tabs defaultValue="overview" variant="line" layout="fill" contentLayout="column">
      <PageHeader
        variant="page"
        title="Usage"
        bordered={false}
        actions={!initialAgentId && <DevicePicker organizationId={organizationId} />}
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
            filters={filters}
            modelColors={modelColors}
            onColorsChange={setModelColors}
            onDaysChange={setDays}
            onModeChange={setMode}
            onFiltersChange={setFilters}
          />
        </PageBody>
      </TabsContent>
      <TabsContent value="limits">
        <PageBody width="reading">
          <UsageLimits agents={agents} {...limits} />
        </PageBody>
      </TabsContent>
    </Tabs>
  );
}
