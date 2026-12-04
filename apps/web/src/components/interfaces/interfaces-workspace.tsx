import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { InterfaceList } from "./interface-list";
import { InterfacePane } from "./interface-pane";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import { PageContent, PageLayout, PageSection } from "@/components/layout/page-layout";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { interfaceLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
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
      <PageContent variant="page">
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
        <PageSection>
          {interfaceId ? (
            <ResourceBoundary
              state={resourceState(detail)}
              name="interface"
              onRetry={() => void detail.refetch()}
            >
              {(data) => (
                <InterfacePane
                  key={`${organizationId}:${data.interface.entityId}`}
                  organizationId={organizationId}
                  response={data}
                />
              )}
            </ResourceBoundary>
          ) : (
            <ResourceBoundary
              state={resourceState(list)}
              name="interfaces"
              onRetry={() => void list.refetch()}
            >
              {(data) => <InterfaceList organizationId={organizationId} interfaces={data} />}
            </ResourceBoundary>
          )}
        </PageSection>
      </PageContent>
    </PageLayout>
  );
}
