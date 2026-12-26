import type { AgentStatusView } from "@substrate/contracts/agent-work";
import type { AgentConfiguration } from "@substrate/contracts/agents";
import type { ExternalAssistantConfiguration } from "@substrate/contracts/external-assistants";

import { Link } from "@tanstack/react-router";

import type { Ref } from "react";

import { WorkIndicator } from "../work-ui";
import { AgentAvatarView } from "@/components/agents/agent-avatar";
import { AssistantSidebarGroup } from "@/components/external-assistants/assistant-sidebar-group";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { toneFill } from "@/components/feedback/badges/tag-styles";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ListBody } from "@/components/feedback/list-body";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import {
  PageSidebar,
  PageSidebarContent,
  PageSidebarGroupTitle,
  PageSidebarHeader,
} from "@/components/layout/page-layout";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMinWidth } from "@/hooks/media/use-media-query";
import type { AgentSection } from "@/lib/agent-work/agent-sections";
import { agentStatus } from "@/lib/agent-work/status";
import { agentLink } from "@/lib/navigation/record-links";
import { listPhase, type ResourceState } from "@/lib/resource-state";
import { cn } from "cn";
import { Bot, Gauge, Hand, Plug, Plus, Repeat, Store } from "lucide-react";

const sectionLinks: [AgentSection, string, typeof Repeat][] = [
  ["needs-you", "Needs you", Hand],
  ["routines", "Routines", Repeat],
  ["usage", "Usage", Gauge],
  ["marketplace", "Marketplace", Store],
  ["connections", "Connections", Plug],
];

export function AgentsWorkspaceSidebar({
  agentId,
  assistantId,
  assistants,
  agents,
  catalog,
  status,
  selectedSection,
  pendingCount,
  newAgentButton,
  onCreate,
  onRetry,
}: {
  agentId?: string;
  assistantId?: string;
  assistants: ExternalAssistantConfiguration[];
  agents: AgentConfiguration[];
  catalog: ResourceState<unknown>;
  status: (id: string) => AgentStatusView | undefined;
  selectedSection?: AgentSection;
  pendingCount: number;
  newAgentButton: Ref<HTMLButtonElement>;
  onCreate: () => void;
  onRetry: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const desktop = useMinWidth("md");
  const buttonSize = desktop ? "default" : "selection";
  const mobileEmpty =
    !desktop && catalog.status === "ready" && agents.length === 0 && assistants.length === 0;
  return (
    <PageSidebar aria-label="Agents">
      <PageSidebarHeader
        mobileSearch
        title="Agents"
        actions={
          <IconAction label="New agent" ref={newAgentButton} onClick={onCreate}>
            <Plus aria-hidden="true" />
          </IconAction>
        }
      />
      {!desktop && (
        <nav aria-label="Agent views" className="flex gap-1 overflow-x-auto px-3 py-1">
          {sectionLinks.map(([section, label]) => (
            <Button
              key={section}
              asChild
              variant="ghost"
              size="selection"
              aria-current={selectedSection === section ? "page" : undefined}
            >
              <Link
                {...agentLink(organizationId, undefined, { section })}
                activeOptions={section === "marketplace" ? undefined : { explicitUndefined: true }}
              >
                <span className="text-xs">{label}</span>
                {section === "needs-you" && pendingCount > 0 && (
                  <span
                    className={cn(
                      "shrink-0 rounded-full px-1.5 text-xs font-medium text-warning-text tabular-nums",
                      toneFill.warning,
                    )}
                  >
                    <span className="sr-only">, </span>
                    {pendingCount}
                  </span>
                )}
              </Link>
            </Button>
          ))}
        </nav>
      )}
      <PageSidebarContent variant={mobileEmpty ? "empty" : "list"}>
        {mobileEmpty && (
          <ContentNotice
            icon={Bot}
            title="Create your first agent"
            description="Get help with your work. Create an agent, then connect it to a desktop to get started."
            action={
              <Button size="selection" onClick={onCreate}>
                <Plus aria-hidden="true" />
                Create agent
              </Button>
            }
          />
        )}
        <nav aria-label="Agent views" className="hidden min-w-0 grid-cols-1 gap-0.5 md:grid">
          {sectionLinks.map(([section, label, Icon]) => (
            <Button
              key={section}
              asChild
              variant="sidebar"
              size={buttonSize}
              aria-current={selectedSection === section ? "page" : undefined}
            >
              <Link
                {...agentLink(organizationId, undefined, { section })}
                activeOptions={section === "marketplace" ? undefined : { explicitUndefined: true }}
              >
                <Icon aria-hidden="true" className="size-4" />
                <span className="min-w-0 flex-1 truncate text-left">{label}</span>
                {section === "needs-you" && pendingCount > 0 && (
                  <span
                    className={cn(
                      "ml-auto shrink-0 rounded-full px-1.5 text-xs font-medium text-warning-text tabular-nums",
                      toneFill.warning,
                    )}
                  >
                    <span className="sr-only">, </span>
                    {pendingCount}
                  </span>
                )}
              </Link>
            </Button>
          ))}
        </nav>
        {(agents.length > 0 || catalog.status !== "ready") && (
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
                    onRetry={catalog.status === "unavailable" ? undefined : onRetry}
                  />
                </div>
              }
              empty={
                <div className="px-2 max-md:py-6">
                  <ContentNotice
                    variant={desktop ? "inline" : "compact"}
                    icon={Bot}
                    title="No agents yet"
                    description="Create an agent here, then connect it to a desktop to start working."
                    action={
                      !desktop && (
                        <Button size="selection" onClick={onCreate}>
                          <Plus aria-hidden="true" />
                          Create agent
                        </Button>
                      )
                    }
                  />
                </div>
              }
            >
              {(rows) =>
                rows.map((agent) => {
                  const state = status(agent.id);
                  const indicator = state && agentStatus(state);
                  return (
                    <Button
                      key={agent.id}
                      asChild
                      variant="sidebar"
                      size={buttonSize}
                      aria-current={agent.id === agentId ? "page" : undefined}
                    >
                      <Link {...agentLink(organizationId, agent.id)}>
                        <span className="relative grid size-9 shrink-0 place-items-center md:size-6">
                          <AgentAvatarView avatar={agent.avatar} size={desktop ? "sm" : "lg"} />
                          {indicator && (
                            <WorkIndicator
                              tone={indicator.tone}
                              label={desktop ? indicator.label : undefined}
                              compact
                            />
                          )}
                        </span>
                        <span className="min-w-0 flex-1 text-left">
                          <span className="block truncate">{agent.name}</span>
                          {!desktop && indicator && (
                            <span className="block truncate text-xs font-normal text-muted-foreground">
                              {indicator.label}
                            </span>
                          )}
                        </span>
                      </Link>
                    </Button>
                  );
                })
              }
            </ListBody>
          </section>
        )}
        {(assistants.length > 0 || catalog.status !== "ready") && (
          <AssistantSidebarGroup
            organizationId={organizationId}
            catalog={catalog}
            assistants={assistants}
            selectedId={assistantId}
            desktop={desktop}
            onRetry={onRetry}
          />
        )}
      </PageSidebarContent>
    </PageSidebar>
  );
}
