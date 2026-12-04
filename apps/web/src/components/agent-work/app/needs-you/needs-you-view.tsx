import type { ReactNode } from "react";

import { WorkList, type WorkListGroup } from "../work-list";
import { WorkConsoleLayout } from "./work-console-layout";
import { ContentNotice } from "@/components/feedback/content-notice";
import { OptionSelect } from "@/components/forms/option-select";
import { PageHeader } from "@/components/layout/page-header";
import { MobileBackButton } from "@/components/layout/page-layout/mobile-back-button";
import { CheckCheck, Hand } from "lucide-react";

export function NeedsYouView({
  groups,
  count,
  agentId,
  agents,
  onAgentChange,
  loading,
  error,
  onRetry,
  onSelect,
  detail,
}: {
  groups: WorkListGroup[];
  count: number;
  agentId: string;
  agents: { id: string; name: string }[];
  onAgentChange: (agentId: string) => void;
  loading: boolean;
  error: Error | null;
  onRetry: () => void;
  onSelect: (id: string) => void;
  detail?: ReactNode;
}) {
  return (
    <WorkConsoleLayout
      label="Needs you inbox"
      header={
        <>
          <PageHeader
            variant="pane"
            leading={<MobileBackButton label="Back to agents" />}
            title="Needs you"
            icon={<Hand aria-hidden="true" className="size-5" />}
          />
          <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
            <p className="text-xs text-muted-foreground">
              {count} pending {count === 1 ? "decision" : "decisions"} · Oldest first
            </p>
            {agents.length > 1 && (
              <OptionSelect
                value={agentId}
                onChange={onAgentChange}
                options={[
                  { value: "all", label: "All agents" },
                  ...agents.map((agent) => ({ value: agent.id, label: agent.name })),
                ]}
                trigger={{ "aria-label": "Filter by agent", size: "sm", className: "max-w-56" }}
              />
            )}
          </div>
        </>
      }
      list={
        <WorkList
          groups={groups}
          loading={loading}
          error={error}
          onRetry={onRetry}
          onSelect={onSelect}
          empty={
            <ContentNotice
              icon={CheckCheck}
              title={agentId === "all" ? "Nothing needs you" : "Nothing needs you from this agent"}
              description="Pending questions, approvals, and recovery decisions appear here. Finished work stays in each agent’s Work history."
            />
          }
        />
      }
      detail={detail}
    />
  );
}
