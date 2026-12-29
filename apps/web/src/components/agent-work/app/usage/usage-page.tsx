import type { AgentConfiguration } from "@substrate/contracts/agents";

import { useNavigate, useSearch } from "@tanstack/react-router";

import { useState } from "react";

import { UsageLimits, type LimitsSource } from "./usage-limits";
import { UsageOverview } from "./usage-overview";
import type { UsageDays, UsageFilters, UsageMode } from "./usage-summary";
import { useUsageLimits } from "./use-usage-limits";
import { DevicePicker } from "@/components/devices/device-picker";
import { PageBody, PageTabBar } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { PageMobileBackButton } from "@/components/layout/page-layout/page-mobile-back-button";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useDeviceTarget } from "@/queries/device/hooks";
import { RefreshCw } from "lucide-react";

export function UsagePage({
  agents,
  initialAgentId,
  limits: server,
}: {
  agents: AgentConfiguration[];
  initialAgentId?: string;
  limits: LimitsSource;
}) {
  const { organizationId } = useWorkspaceScope();
  const target = useDeviceTarget(organizationId, undefined, initialAgentId);
  const targetId = target.kind === "device" ? target.device.deviceId : undefined;
  const tab = useSearch({ strict: false, select: (search) => search.usageTab ?? "overview" });
  const navigate = useNavigate({ from: "/agents" });
  const limits = useUsageLimits(agents, server, tab === "limits");
  const [days, setDays] = useState<UsageDays>(7);
  const [mode, setMode] = useState<UsageMode>("costUsd");
  const [modelColors, setModelColors] = useState(() => new Map<string, string>());
  const [filters, setFilters] = useState<UsageFilters>(() =>
    initialAgentId ? { agent: { operator: "is", values: [initialAgentId] } } : {},
  );

  return (
    <Tabs
      value={tab}
      variant="line"
      layout="fill"
      contentLayout="column"
      onValueChange={(next) => {
        void navigate({
          to: "/agents",
          search: (previous) => ({
            ...previous,
            usageTab: next === "limits" ? ("limits" as const) : undefined,
          }),
          replace: true,
          resetScroll: false,
        });
      }}
    >
      <PageHeader
        variant="page"
        title="Usage"
        actions={
          <div className="flex items-center gap-2">
            {!initialAgentId && <DevicePicker organizationId={organizationId} />}
            {tab === "limits" && (
              <Button
                variant="outline"
                size="sm"
                onClick={limits.onRefresh}
                disabled={limits.refreshing}
                aria-busy={limits.refreshing}
              >
                <RefreshCw
                  aria-hidden="true"
                  className={limits.refreshing ? "motion-safe:animate-spin" : undefined}
                />
                Refresh limits
              </Button>
            )}
          </div>
        }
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
        <PageBody scroll="content">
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
        <PageBody>
          <UsageLimits {...limits} />
        </PageBody>
      </TabsContent>
    </Tabs>
  );
}
