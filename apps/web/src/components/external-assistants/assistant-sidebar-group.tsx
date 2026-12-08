import type { ExternalAssistantConfiguration } from "@substrate/contracts/external-assistants";

import { Link } from "@tanstack/react-router";

import { AssistantStatusIcon } from "./assistant-status";
import { ProviderMark } from "@/components/agents/provider-mark/provider-mark";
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
  selectedId,
  desktop,
  onRetry,
}: {
  organizationId: string;
  catalog: ResourceState<{ assistants: ExternalAssistantConfiguration[] }>;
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
          items: catalog.data?.assistants,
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
              className="w-full justify-start"
            >
              <Link {...assistantLink(organizationId, assistant.id)}>
                <ActorAvatar actor={assistantActor(assistant)} />
                <span className="flex min-w-0 flex-1 items-center gap-1.5">
                  <span className="min-w-0 truncate text-left">{assistant.name}</span>
                  <ProviderMark provider={assistant.provider} size="xs" />
                  <span className="sr-only">, {assistantSource(assistant)}</span>
                </span>
                <AssistantStatusIcon assistant={assistant} />
              </Link>
            </Button>
          ))
        }
      </ListBody>
    </section>
  );
}
