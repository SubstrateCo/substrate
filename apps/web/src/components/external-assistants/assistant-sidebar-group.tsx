import type { ExternalAssistantConfiguration } from "@substrate/contracts/external-assistants";

import { Link } from "@tanstack/react-router";

import { AssistantStatusIcon } from "./assistant-status";
import { AgentName } from "@/components/agents/agent-name";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ListBody } from "@/components/feedback/list-body";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { PageSidebarGroupTitle } from "@/components/layout/page-layout";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Button } from "@/components/ui/button";
import { assistantActor, assistantSource } from "@/lib/external-assistants/status";
import { assistantLink } from "@/lib/navigation/record-links";
import { listPhase, type ResourceState } from "@/lib/resource-state";

/** The owner's external assistants in the Agents sidebar, under their own agents. */
export function AssistantSidebarGroup({
  organizationId,
  catalog,
  assistants,
  selectedId,
  desktop,
  onRetry,
}: {
  organizationId: string;
  catalog: ResourceState<unknown>;
  assistants: ExternalAssistantConfiguration[];
  selectedId: string | undefined;
  desktop: boolean;
  onRetry: () => void;
}) {
  return (
    <section
      aria-label="External assistants"
      aria-busy={catalog.status === "loading"}
      className="grid min-w-0 grid-cols-1 gap-0.5"
    >
      <PageSidebarGroupTitle>External assistants</PageSidebarGroupTitle>
      <ListBody
        phase={listPhase({
          items: assistants,
          loading: catalog.status === "loading",
          error: catalog.error,
        })}
        loading={<LoadingState label="Loading assistants" variant="compact" />}
        error={
          <div className="px-2">
            <ErrorState
              variant="inline"
              title={
                catalog.status === "unavailable"
                  ? "Assistants unavailable"
                  : "Couldn’t load assistants"
              }
              onRetry={catalog.status === "unavailable" ? undefined : onRetry}
            />
          </div>
        }
        empty={
          <div className="px-2">
            <ContentNotice variant="inline" align="start" title="No assistants yet" />
          </div>
        }
      >
        {(rows) =>
          rows.map((assistant) => (
            <Button
              key={assistant.id}
              asChild
              variant="sidebar"
              size={desktop ? "default" : "selection"}
              aria-current={assistant.id === selectedId ? "page" : undefined}
            >
              <Link {...assistantLink(organizationId, assistant.id)}>
                <ActorAvatar actor={assistantActor(assistant)} />
                <AgentName name={assistant.name} provider={assistant.provider} className="flex-1" />
                <span className="sr-only">, {assistantSource(assistant)}</span>
                <AssistantStatusIcon assistant={assistant} />
              </Link>
            </Button>
          ))
        }
      </ListBody>
    </section>
  );
}
