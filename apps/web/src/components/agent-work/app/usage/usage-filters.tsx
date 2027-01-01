import type { UsageReport } from "@substrate/contracts/agent-work/desktop";
import type { AgentConfiguration } from "@substrate/contracts/agents";
import { harnessKinds } from "@substrate/contracts/harness-runtime";

import type { UsageDays, UsageFilters as UsageFilterValue, UsageMode } from "./usage-summary";
import { HarnessIcon } from "@/components/agents/model-picker/harness-icon";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { FilterBar, type FilterField } from "@/components/filters";
import { FilterPicker } from "@/components/filters/filter-picker";
import { withClause } from "@/components/filters/filter-value";
import type { OptionFilterField } from "@/components/filters/types";
import { PageToolbar } from "@/components/layout/page-layout";
import { actorFilterOptions } from "@/components/people/actor-filter-options";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { harnessLabel } from "@/lib/agents/harness/harness-meta";
import { Bot, CalendarDays, ChartNoAxesCombined, ChevronDown, Layers, X } from "lucide-react";

const ranges = ([1, 7, 30, 90] as const).map((days) => ({
  days,
  value: String(days),
  label: days === 1 ? "24 hours" : `${days} days`,
}));
const modes = [
  { value: "costUsd", label: "Cost" },
  { value: "tokens", label: "Tokens" },
  { value: "turns", label: "Turns" },
] as const;
const selectors: FilterField<"period" | "metric">[] = [
  {
    id: "period",
    label: "Period",
    icon: CalendarDays,
    kind: "option",
    required: true,
    multiple: false,
    options: ranges,
  },
  {
    id: "metric",
    label: "Metric",
    icon: ChartNoAxesCombined,
    kind: "option",
    required: true,
    multiple: false,
    options: modes,
  },
];

export function UsageFilters({
  agents,
  report,
  days,
  mode,
  filters,
  onDaysChange,
  onModeChange,
  onFiltersChange,
}: {
  agents: AgentConfiguration[];
  report?: UsageReport;
  days: UsageDays;
  mode: UsageMode;
  filters: UsageFilterValue;
  onDaysChange: (days: UsageDays) => void;
  onModeChange: (mode: UsageMode) => void;
  onFiltersChange: (filters: UsageFilterValue) => void;
}) {
  const fields: OptionFilterField<"agent" | "harness">[] = [
    {
      id: "agent",
      label: "Agent",
      icon: Bot,
      kind: "option",
      multiple: true,
      pluralLabel: "agents",
      operators: ["is", "is not"],
      options: [
        ...actorFilterOptions(
          agents.map((agent) => ({
            type: "agent" as const,
            entityId: agent.id,
            name: agent.name,
            avatar: agent.avatar,
          })),
        ),
        ...[...new Set(report?.rows.map((row) => row.userAgentId) ?? [])]
          .values()
          .filter((id) => !agents.some((agent) => agent.id === id))
          .map((id) => ({
            value: id,
            label: "Former agent",
            detail: id,
            icon: <Bot aria-hidden="true" className="size-3.5" />,
          }))
          .toArray(),
      ],
    },
    {
      id: "harness",
      label: "Harness",
      icon: Layers,
      kind: "option",
      multiple: true,
      pluralLabel: "harnesses",
      operators: ["is", "is not"],
      options: [
        ...harnessKinds.map((harness) => ({
          value: harness,
          label: harnessLabel(harness),
          icon: <HarnessIcon harness={harness} compact />,
        })),
        ...[...new Set(report?.rows.map((row) => row.harness ?? "") ?? [])]
          .values()
          .filter((harness) => !harnessKinds.some((known) => known === harness))
          .map((harness) => ({
            value: harness,
            label: harness || "Unknown harness",
            icon: <Layers aria-hidden="true" className="size-3.5" />,
          }))
          .toArray(),
      ],
    },
  ];

  const active = fields.filter((field) => filters[field.id]?.values.length);
  const conditions = (
    <FilterBar
      aria-label="Usage filters"
      fields={active}
      value={filters}
      clearable={false}
      onValueChange={onFiltersChange}
    />
  );
  return (
    <PageToolbar
      filters={
        <div className="flex max-w-full min-w-0 flex-wrap items-center gap-2">
          <FilterPicker
            fields={fields}
            value={filters}
            onClauseChange={(id, clause) => onFiltersChange(withClause(filters, id, clause))}
          />
          {active.length > 1 ? (
            <>
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="outline" size="sm">
                    {active.map(({ id, icon: Icon, label, pluralLabel }) => {
                      const clause = filters[id]!;
                      const count = clause.values.length;
                      return (
                        <span key={id} className="inline-flex items-center gap-1">
                          <Icon aria-hidden="true" />
                          {clause.operator === "is not" && "Exclude "}
                          {count} {count === 1 ? label.toLowerCase() : pluralLabel}
                        </span>
                      );
                    })}
                    <ChevronDown aria-hidden="true" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="start" width="wide" aria-label="Usage filters">
                  {conditions}
                </PopoverContent>
              </Popover>
              <IconAction label="Clear filters" onClick={() => onFiltersChange({})}>
                <X aria-hidden="true" />
              </IconAction>
            </>
          ) : (
            conditions
          )}
        </div>
      }
      actions={
        <FilterBar
          aria-label="Usage display"
          fields={selectors}
          value={{
            period: { operator: "is", values: [String(days)] },
            metric: { operator: "is", values: [mode] },
          }}
          clearable={false}
          onValueChange={(next) => {
            const range = ranges.find((option) => option.value === next.period?.values[0]);
            const metric = modes.find((option) => option.value === next.metric?.values[0]);
            if (range && range.days !== days) onDaysChange(range.days);
            if (metric && metric.value !== mode) onModeChange(metric.value);
          }}
        />
      }
    />
  );
}
