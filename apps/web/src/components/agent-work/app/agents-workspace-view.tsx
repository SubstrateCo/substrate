import type { AgentAvatarCode } from "@substrate/contracts/agents";

import { Link, type LinkProps } from "@tanstack/react-router";

import type { ReactNode, Ref } from "react";

import { WorkIndicator } from "../work-indicator";
import { AgentAvatarView } from "@/components/agents/agent-avatar";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/error-state";
import { ListBody } from "@/components/feedback/list-body";
import { LoadingState } from "@/components/feedback/loading-state";
import { StaleNotice } from "@/components/feedback/stale-notice";
import { toneFill } from "@/components/feedback/tag-styles";
import { MobileSectionNav } from "@/components/layout/mobile-section-nav";
import {
  PageContent,
  PageLayout,
  PageSidebar,
  PageSidebarContent,
  PageSidebarGroupTitle,
  PageSidebarHeader,
} from "@/components/layout/page-layout";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { WorkStatus } from "@/lib/agent-work/status";
import { listPhase, type ResourceState } from "@/lib/resource-state";
import { cn } from "cn";
import { Hand, Plus } from "lucide-react";

export type AgentListItem = {
  id: string;
  name: string;
  avatar: AgentAvatarCode;
  status?: WorkStatus;
};

export function AgentsWorkspaceView({
  agents,
  catalog,
  onRetryCatalog,
  needsYouCount,
  selectedAgentId,
  agentLink,
  onCreate,
  createButtonRef,
  editor,
  content,
  sheet,
  aside,
}: {
  agents: AgentListItem[];
  catalog: ResourceState<unknown>;
  onRetryCatalog: () => void;
  needsYouCount: number;
  selectedAgentId?: string;
  agentLink: (agentId?: string) => LinkProps;
  onCreate: () => void;
  createButtonRef?: Ref<HTMLButtonElement>;
  editor?: ReactNode;
  content: ReactNode;
  sheet?: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <>
      <PageLayout
        id="agents"
        aria-label="Agents"
        mobileView={selectedAgentId ? "content" : undefined}
      >
        <PageSidebar
          aria-label="Agents"
          mobileNavigation={
            <MobileSectionNav
              label="Agents"
              current={agents.find((agent) => agent.id === selectedAgentId)?.name ?? "Needs you"}
              items={[
                {
                  key: "needs-you",
                  label: needsYouCount ? `Needs you (${needsYouCount})` : "Needs you",
                  link: agentLink(),
                  icon: <Hand aria-hidden="true" />,
                  current: !selectedAgentId,
                },
                ...agents.map((agent) => ({
                  key: agent.id,
                  label: agent.name,
                  link: agentLink(agent.id),
                  icon: (
                    <span className="relative grid size-6 shrink-0 place-items-center">
                      <AgentAvatarView avatar={agent.avatar} />
                      {agent.status && (
                        <WorkIndicator
                          tone={agent.status.tone}
                          label={agent.status.label}
                          compact
                        />
                      )}
                    </span>
                  ),
                  current: agent.id === selectedAgentId,
                })),
              ]}
              actions={
                <Button
                  ref={createButtonRef}
                  variant="ghost"
                  size="selection"
                  aria-label="New agent"
                  onClick={onCreate}
                >
                  <Plus aria-hidden="true" />
                  New agent
                </Button>
              }
            />
          }
        >
          <PageSidebarHeader
            title="Agents"
            actions={
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    ref={createButtonRef}
                    size="icon-sm"
                    variant="ghost"
                    aria-label="New agent"
                    onClick={onCreate}
                  >
                    <Plus aria-hidden="true" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>New agent</TooltipContent>
              </Tooltip>
            }
          />
          <PageSidebarContent>
            <nav aria-label="Agent views" className="grid min-w-0 grid-cols-1 gap-0.5">
              <Button
                asChild
                variant="sidebar"
                aria-current={!selectedAgentId ? "page" : undefined}
                className="w-full justify-start"
              >
                <Link {...agentLink()} activeOptions={{ explicitUndefined: true }}>
                  <Hand aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate text-left">Needs you</span>
                  {needsYouCount > 0 && (
                    <span
                      className={cn(
                        "ml-auto shrink-0 rounded-full px-1.5 text-xs font-medium text-warning-text tabular-nums",
                        toneFill.warning,
                      )}
                    >
                      <span className="sr-only">, </span>
                      {needsYouCount}
                    </span>
                  )}
                </Link>
              </Button>
            </nav>
            <section
              aria-label="Your agents"
              aria-busy={catalog.status === "loading"}
              className="grid min-w-0 grid-cols-1 gap-0.5"
            >
              <PageSidebarGroupTitle>Your agents</PageSidebarGroupTitle>
              <ListBody
                phase={listPhase({
                  items: agents,
                  loading: catalog.status === "loading",
                  error: catalog.error,
                })}
                loading={<LoadingState label="Loading agents" variant="compact" />}
                error={
                  <div className="px-2">
                    <ErrorState
                      variant="inline"
                      title={
                        catalog.status === "unavailable"
                          ? "Agents unavailable"
                          : "Couldn’t load agents"
                      }
                      onRetry={catalog.status === "unavailable" ? undefined : onRetryCatalog}
                    />
                  </div>
                }
                empty={
                  <div className="px-2">
                    <ContentNotice variant="inline" title="No agents yet" />
                  </div>
                }
                stale={
                  <StaleNotice
                    className="px-2"
                    title="Couldn’t load agents"
                    onRetry={onRetryCatalog}
                  />
                }
              >
                {(rows) =>
                  rows.map((agent) => (
                    <Button
                      key={agent.id}
                      asChild
                      variant="sidebar"
                      aria-current={agent.id === selectedAgentId ? "page" : undefined}
                      className="w-full justify-start"
                    >
                      <Link {...agentLink(agent.id)}>
                        <span className="relative grid size-6 shrink-0 place-items-center">
                          <AgentAvatarView avatar={agent.avatar} />
                          {agent.status && (
                            <WorkIndicator
                              tone={agent.status.tone}
                              label={agent.status.label}
                              compact
                            />
                          )}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-left">{agent.name}</span>
                      </Link>
                    </Button>
                  ))
                }
              </ListBody>
            </section>
          </PageSidebarContent>
        </PageSidebar>
        <PageContent>{content}</PageContent>
        {sheet}
        {aside}
      </PageLayout>
      {editor}
    </>
  );
}
