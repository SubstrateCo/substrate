import type { InterfaceSummary } from "@substrate/contracts/interfaces";

import { useQuery } from "@tanstack/react-query";
import { Link, linkOptions, useNavigate } from "@tanstack/react-router";

import { InterfaceDetailPane } from "./interface-detail-pane";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ListBody } from "@/components/feedback/list-body";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import {
  PageContent,
  PageLayout,
  PageMobileBackButton,
  PageSection,
  PageSidebar,
  PageSidebarContent,
  PageSidebarHeader,
  PageSidebarNav,
  PageToolbar,
  PageView,
} from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { RecordSidebarGroups } from "@/components/record-sidebar/record-sidebar-groups";
import { useRecordGroupDialog } from "@/components/record-sidebar/use-record-group-dialog";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { interfaceLink } from "@/lib/navigation/record-links";
import { listPhase, resourceState } from "@/lib/resource-state";
import { interfacesQueryOptions } from "@/queries/interfaces/options";
import { ArrowRight, LayoutDashboard, Search } from "lucide-react";

const overviewLink = (organizationId: string, query: string) =>
  linkOptions({
    to: "/interfaces",
    search: { workspaceId: organizationId, overview: true, search: query || undefined },
  });

export function InterfacesWorkspace({
  interfaceId,
  query,
  overview,
}: {
  interfaceId?: string;
  query: string;
  overview?: boolean;
}) {
  const { organizationId } = useWorkspaceScope();
  const navigate = useNavigate();
  const resource = useQuery(interfacesQueryOptions(organizationId));
  const state = resourceState(resource);
  const desktop = useMinWidth("md");
  const showOverview = overview ?? Boolean(query);
  const allInterfaces = overviewLink(organizationId, query);
  const groupDialog = useRecordGroupDialog();
  const items = state.data ?? [];

  return (
    <PageLayout
      id="interfaces"
      aria-label="Interfaces application"
      mobileNavigation
      mobileView={interfaceId || showOverview ? "content" : "sidebar"}
      onMobileBack={() =>
        void navigate({
          ...allInterfaces,
          search: { ...allInterfaces.search, overview: Boolean(interfaceId && showOverview) },
          resetScroll: false,
        })
      }
    >
      <PageSidebar aria-label="Interfaces">
        <PageSidebarHeader title="Interfaces" actions={groupDialog.headerAction} />
        <PageSidebarContent>
          <PageSidebarNav
            label="Interfaces navigation"
            items={[
              {
                key: "all",
                label: "All interfaces",
                icon: LayoutDashboard,
                link: {
                  ...allInterfaces,
                  activeOptions: { exact: true, explicitUndefined: true },
                },
                current: !interfaceId && (desktop || showOverview),
              },
            ]}
          />
          <RecordSidebarGroups
            dialog={groupDialog}
            entityType="interface"
            selectedId={interfaceId}
            items={items.map((item) => ({
              id: item.interfaceId,
              name: item.name,
              icon: <LayoutDashboard aria-hidden="true" />,
              link: {
                ...interfaceLink(organizationId, item.interfaceId),
                activeOptions: { exact: true, explicitUndefined: true },
                search: {
                  ...allInterfaces.search,
                  overview: false,
                  interfaceId: item.interfaceId,
                },
              },
            }))}
          />
        </PageSidebarContent>
      </PageSidebar>
      <PageContent>
        {interfaceId ? (
          <InterfaceDetailPane
            key={`${organizationId}:${interfaceId}`}
            organizationId={organizationId}
            interfaceId={interfaceId}
          />
        ) : (
          <PageView
            header={
              <PageHeader
                mobileSearch
                title="Interfaces"
                leading={<PageMobileBackButton label="Back to interfaces" />}
              />
            }
          >
            <ResourceBoundary
              state={state}
              name="interfaces"
              onRetry={() => void resource.refetch()}
            >
              {(data) => (
                <InterfaceList organizationId={organizationId} interfaces={data} query={query} />
              )}
            </ResourceBoundary>
          </PageView>
        )}
      </PageContent>
    </PageLayout>
  );
}

function InterfaceList({
  organizationId,
  interfaces,
  query,
}: {
  organizationId: string;
  interfaces: readonly InterfaceSummary[];
  query: string;
}) {
  const navigate = useNavigate({ from: "/interfaces/" });
  const search = query.trim().toLocaleLowerCase();
  const matches = interfaces.filter((item) =>
    `${item.name} ${item.description}`.toLocaleLowerCase().includes(search),
  );
  if (!interfaces.length) {
    return (
      <ContentNotice
        icon={LayoutDashboard}
        title="No interfaces yet"
        description="Ask an agent to build a saved view or dashboard from your workspace data."
      />
    );
  }
  return (
    <PageSection>
      <PageToolbar
        search={{
          label: "Search interfaces",
          placeholder: "Search interfaces",
          value: query,
          onChange: (value) =>
            void navigate({
              search: (previous) => ({ ...previous, search: value || undefined }),
              replace: true,
              resetScroll: false,
            }),
        }}
      />
      <ListBody
        phase={listPhase({ items: matches })}
        loading={null}
        error={null}
        empty={
          <ContentNotice
            icon={Search}
            title="No matching interfaces"
            description="Try a different name or keyword."
          />
        }
      >
        {(rows) => (
          <ul aria-label="Interfaces" className="grid gap-2">
            {rows.map((item) => (
              <li key={item.interfaceId}>
                <Item asChild variant="outline">
                  <Link
                    {...interfaceLink(organizationId, item.interfaceId)}
                    search={{
                      ...overviewLink(organizationId, query).search,
                      overview: false,
                      interfaceId: item.interfaceId,
                    }}
                  >
                    <ItemMedia variant="icon">
                      <LayoutDashboard aria-hidden="true" />
                    </ItemMedia>
                    <ItemContent>
                      <ItemTitle>{item.name}</ItemTitle>
                      {item.description && <ItemDescription>{item.description}</ItemDescription>}
                      <span className="text-xs text-muted-foreground">Version {item.version}</span>
                    </ItemContent>
                    <ItemActions>
                      <ArrowRight aria-hidden="true" className="size-4 text-muted-foreground" />
                    </ItemActions>
                  </Link>
                </Item>
              </li>
            ))}
          </ul>
        )}
      </ListBody>
    </PageSection>
  );
}
