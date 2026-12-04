import type { AgentConfiguration } from "@substrate/contracts/agents";

import { Link, type LinkProps } from "@tanstack/react-router";

import type { ReactNode, Ref } from "react";

import { WorkIndicator } from "../work-indicator";
import { AgentAvatarView } from "@/components/agents/agent-avatar";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { toneFill } from "@/components/feedback/badges/tag-styles";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ListBody } from "@/components/feedback/list-body";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import {
  PageContent,
  PageLayout,
  PageSidebar,
  PageSidebarContent,
  PageSidebarGroupTitle,
  PageSidebarHeader,
} from "@/components/layout/page-layout";
import { Button } from "@/components/ui/button";
import { useMediaQuery } from "@/hooks/use-media-query";
import type { WorkStatus } from "@/lib/agent-work/status";
import { listPhase, type ResourceState } from "@/lib/resource-state";
import { cn } from "cn";
import { Hand, Plus, Repeat } from "lucide-react";

export type AgentListItem = Pick<AgentConfiguration, "id" | "name" | "avatar"> & {
  status?: WorkStatus;
};

export function AgentsWorkspaceView({
  agents,
  catalog,
  onRetryCatalog,
  needsYouCount,
  selectedAgentId,
  needsYouSelected,
  onMobileBack,
  routinesSelected,
  routinesLink,
  agentLink,
  onCreate,
  createButtonRef,
  editor,
  content,
  aside,
}: {
  agents: AgentListItem[];
  catalog: ResourceState<unknown>;
  onRetryCatalog: () => void;
  needsYouCount: number;
  selectedAgentId?: string;
  needsYouSelected: boolean;
  onMobileBack: () => void;
  routinesSelected: boolean;
  routinesLink: LinkProps;
  agentLink: (agentId?: string) => LinkProps;
  onCreate: () => void;
  createButtonRef?: Ref<HTMLButtonElement>;
  editor?: ReactNode;
  content: ReactNode;
  aside?: ReactNode;
}) {
  const desktop = useMediaQuery("(min-width: 768px)");
  const routines = (
    <Button
      asChild
      variant="sidebar"
      size={desktop ? "default" : "selection"}
      aria-current={routinesSelected ? "page" : undefined}
      className="w-full justify-start"
    >
      <Link {...routinesLink} activeOptions={{ explicitUndefined: true }}>
        <Repeat aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-left">Routines</span>
      </Link>
    </Button>
  );
  return (
    <>
      <PageLayout
        id="agents"
        aria-label="Agents"
        mobileView={selectedAgentId || routinesSelected || needsYouSelected ? "content" : "sidebar"}
        onMobileBack={onMobileBack}
      >
        <PageSidebar aria-label="Agents">
          <PageSidebarHeader
            title="Agents"
            actions={
              <IconAction label="New agent" ref={createButtonRef} onClick={onCreate}>
                <Plus aria-hidden="true" />
              </IconAction>
            }
          />
          <PageSidebarContent>
            <nav aria-label="Agent views" className="grid min-w-0 grid-cols-1 gap-0.5">
              <Button
                asChild
                variant="sidebar"
                size={desktop ? "default" : "selection"}
                aria-current={
                  !selectedAgentId && !routinesSelected && (desktop || needsYouSelected)
                    ? "page"
                    : undefined
                }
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
              {desktop && routines}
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
                      size={desktop ? "default" : "selection"}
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
            {!desktop && routines}
          </PageSidebarContent>
        </PageSidebar>
        <PageContent>{content}</PageContent>
        {aside}
      </PageLayout>
      {editor}
    </>
  );
}
