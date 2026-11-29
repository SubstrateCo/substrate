import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { InterfaceList } from "./interface-list";
import { InterfacePane } from "./interface-pane";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ErrorState } from "@/components/feedback/error-state";
import { LoadingState } from "@/components/feedback/loading-state";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import { PageContent, PageLayout } from "@/components/layout/page-layout";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { interfaceLink } from "@/lib/navigation/record-links";
import { interfaceQueryOptions, interfacesQueryOptions } from "@/queries/interfaces/options";

export function InterfacesWorkspace({ interfaceId }: { interfaceId?: string }) {
  const { organizationId } = useWorkspaceScope();
  const list = useQuery({
    ...interfacesQueryOptions(organizationId),
    enabled: !interfaceId,
  });
  const detail = useQuery(interfaceQueryOptions(organizationId, interfaceId));
  return (
    <PageLayout id="interfaces" aria-label="Interfaces application">
      <PageContent>
        <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-6">
          {interfaceId ? (
            <div>
              <BackLink>
                <Link {...interfaceLink(organizationId)}>All interfaces</Link>
              </BackLink>
            </div>
          ) : (
            <PageHeader
              title="Interfaces"
              description="Explore your dashboards, forms, and custom views."
            />
          )}
          {!interfaceId && list.error && (
            <ErrorState
              title="Could not load interfaces"
              description={actionErrorMessage(list.error, "Interfaces are unavailable.")}
              onRetry={() => void list.refetch()}
            />
          )}
          {!interfaceId && list.isPending && <LoadingState label="Loading interfaces" />}
          {!interfaceId && list.data && (
            <InterfaceList organizationId={organizationId} interfaces={list.data} />
          )}
          {interfaceId && detail.isPending && <LoadingState label="Loading interface" />}
          {detail.error && (
            <ErrorState
              title="Could not open interface"
              description={actionErrorMessage(detail.error, "This interface is unavailable.")}
              onRetry={() => void detail.refetch()}
            />
          )}
          {detail.data && (
            <InterfacePane
              key={`${organizationId}:${detail.data.interface.entityId}`}
              organizationId={organizationId}
              response={detail.data}
            />
          )}
        </div>
      </PageContent>
    </PageLayout>
  );
}
