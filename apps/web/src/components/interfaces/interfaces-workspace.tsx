import { containerCapabilities } from "@substrate/contracts/access/capabilities";
import { permissionVerbs, type PermissionLevel } from "@substrate/contracts/access/levels";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, linkOptions, useNavigate } from "@tanstack/react-router";

import { useEffect, useState } from "react";

import { interfaceRegistry } from "./catalog/registry";
import { InterfaceNetworkContext } from "./network-context";
import { useInterfaceRuntime } from "./use-interface-runtime";
import {
  mutateInterfaces,
  type InterfaceDetail,
  type listInterfaces,
} from "@/api/interfaces/requests";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { ListBody } from "@/components/feedback/list-body";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import { MoreActionsTrigger } from "@/components/layout/actions/more-actions-trigger";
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
import { ShareAccessSheet } from "@/components/records/management/share-access-sheet";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { formatDateTime } from "@/lib/format/date";
import { interfaceLink } from "@/lib/navigation/record-links";
import { listPhase, resourceState } from "@/lib/resource-state";
import {
  interfacePeopleQueryOptions,
  interfaceQueryOptions,
  interfacesQueryOptions,
} from "@/queries/interfaces/options";
import {
  ActionProvider,
  Renderer,
  StateProvider,
  ValidationProvider,
  VisibilityProvider,
  useActions,
  type Spec,
} from "@json-render/react";
import {
  ArrowRight,
  Globe,
  Info,
  LayoutDashboard,
  List,
  RefreshCw,
  Search,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import { toast } from "sonner";

type InterfaceItems = Awaited<ReturnType<typeof listInterfaces>>;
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
        <PageSidebarHeader
          title="Interfaces"
          actions={
            !desktop && (
              <>
                <IconAction label="All interfaces" asChild>
                  <Link
                    {...allInterfaces}
                    aria-current={!interfaceId && showOverview ? "page" : undefined}
                  >
                    <List aria-hidden="true" />
                    <span className="sr-only">All interfaces</span>
                  </Link>
                </IconAction>
                {groupDialog.mobileAction}
              </>
            )
          }
        />
        <PageSidebarContent>
          {desktop && (
            <PageSidebarNav
              label="Interfaces navigation"
              items={[
                {
                  key: "all",
                  label: "All interfaces",
                  icon: LayoutDashboard,
                  link: allInterfaces,
                  current: !interfaceId,
                },
              ]}
            />
          )}
          <RecordSidebarGroups
            dialog={groupDialog}
            entityType="interface"
            selectedId={interfaceId}
            items={(state.data ?? []).map((item) => ({
              id: item.entityId,
              name: item.name,
              icon: <LayoutDashboard aria-hidden="true" />,
              link: {
                ...interfaceLink(organizationId, item.entityId),
                search: { ...allInterfaces.search, overview: false, interfaceId: item.entityId },
              },
            }))}
          />
        </PageSidebarContent>
      </PageSidebar>
      <PageContent>
        {interfaceId ? (
          <SelectedInterface
            organizationId={organizationId}
            interfaceId={interfaceId}
            query={query}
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

function SelectedInterface({
  organizationId,
  interfaceId,
  query,
}: {
  organizationId: string;
  interfaceId: string;
  query: string;
}) {
  const resource = useQuery(interfaceQueryOptions(organizationId, interfaceId));
  return (
    <ResourceBoundary
      state={resourceState(resource)}
      name="interface"
      onRetry={() => void resource.refetch()}
    >
      {(data) => (
        <InterfacePane
          key={`${organizationId}:${data.interface.entityId}`}
          organizationId={organizationId}
          detail={data.interface}
          query={query}
        />
      )}
    </ResourceBoundary>
  );
}

function InterfaceList({
  organizationId,
  interfaces,
  query,
}: {
  organizationId: string;
  interfaces: InterfaceItems;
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
        description="Ask an agent to build one. For example: “Make me a dashboard of open tasks by project, with a button to mark one complete.”"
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
              <li key={item.entityId}>
                <Item asChild variant="outline">
                  <Link
                    {...interfaceLink(organizationId, item.entityId)}
                    search={{
                      ...overviewLink(organizationId, query).search,
                      interfaceId: item.entityId,
                    }}
                  >
                    <ItemMedia variant="icon">
                      <LayoutDashboard aria-hidden="true" />
                    </ItemMedia>
                    <ItemContent>
                      <ItemTitle>{item.name}</ItemTitle>
                      {item.description && <ItemDescription>{item.description}</ItemDescription>}
                      <span className="text-xs text-muted-foreground">
                        Updated <Timestamp value={item.updatedAt} />
                      </span>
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

function InterfacePane({
  organizationId,
  detail,
  query,
}: {
  organizationId: string;
  detail: InterfaceDetail;
  query: string;
}) {
  const { canManageAccess, canDelete } = containerCapabilities({ level: detail.level });
  const ShareIcon = canManageAccess ? UserPlus : Users;
  const target = { organizationId, interfaceId: detail.entityId };
  const detailKey = interfaceQueryOptions(organizationId, detail.entityId).queryKey;
  const peopleOptions = interfacePeopleQueryOptions(organizationId, detail.entityId);
  const hosts = detail.definition.network.hosts;
  const client = useQueryClient();
  const [reloads, setReloads] = useState(0);
  const [dialog, setDialog] = useState<"share" | "delete" | null>(null);
  const navigate = useNavigate();
  const people = useQuery({ ...peopleOptions, enabled: dialog === "share" });
  const share = useMutation({
    mutationFn: (input: { actorId: string; level: PermissionLevel | null }) =>
      mutateInterfaces({
        data: {
          action: "shareInterface",
          ...target,
          requestId: crypto.randomUUID(),
          actorEntityId: input.actorId,
          level: input.level,
        },
      }),
    onSettled: () => client.invalidateQueries({ queryKey: detailKey }),
  });
  const remove = useMutation({
    mutationFn: () => mutateInterfaces({ data: { action: "deleteInterface", ...target } }),
    onSuccess: async () => {
      const list = interfacesQueryOptions(organizationId).queryKey;
      client.setQueryData<InterfaceItems>(list, (items) =>
        items?.filter((item) => item.entityId !== detail.entityId),
      );
      setDialog(null);
      await navigate(overviewLink(organizationId, query));
      client.removeQueries({ queryKey: detailKey, exact: true });
      client.removeQueries({ queryKey: peopleOptions.queryKey, exact: true });
      await client.invalidateQueries({ queryKey: list });
    },
  });
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col" aria-label={detail.name}>
      <PageView
        header={
          <PageHeader
            leading={<PageMobileBackButton label="Back to interfaces" />}
            mobileSearch
            title={detail.name}
            description={detail.description || undefined}
            actions={
              <>
                <IconAction label="Reload" onClick={() => setReloads((count) => count + 1)}>
                  <RefreshCw aria-hidden="true" />
                </IconAction>
                <Popover>
                  <PopoverTrigger asChild>
                    <Button variant="outline" size="sm">
                      <Info aria-hidden="true" />
                      Details
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="end">
                    <div className="grid gap-4">
                      <div className="grid gap-1">
                        <span className="font-medium">Version {detail.version}</span>
                        <span className="text-muted-foreground">
                          Updated {formatDateTime(detail.updatedAt)}
                        </span>
                      </div>
                      <p className="text-muted-foreground">
                        Runs on this device with your access. Each person sees only the records they
                        can open.
                      </p>
                      <div className="grid gap-2">
                        <span className="flex items-center gap-2 font-medium">
                          <Globe aria-hidden="true" className="size-4" />
                          Web access
                        </span>
                        {hosts.length ? (
                          <ul
                            className="grid gap-1 text-muted-foreground"
                            aria-label="Web hosts this interface can reach"
                          >
                            {hosts.map((host) => (
                              <li key={host} className="truncate font-mono text-xs">
                                {host}
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <span className="text-muted-foreground">
                            None. It reaches only Substrate data.
                          </span>
                        )}
                      </div>
                    </div>
                  </PopoverContent>
                </Popover>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    share.reset();
                    setDialog("share");
                  }}
                >
                  <ShareIcon aria-hidden="true" />
                  {canManageAccess ? "Share" : "View access"}
                </Button>
                {canDelete && (
                  <DropdownMenu>
                    <MoreActionsTrigger />
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        variant="destructive"
                        onSelect={() => {
                          remove.reset();
                          setDialog("delete");
                        }}
                      >
                        <Trash2 aria-hidden="true" />
                        Delete interface
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </>
            }
          />
        }
      >
        <InterfaceView
          key={`${detail.entityId}:${detail.version}:${reloads}`}
          organizationId={organizationId}
          detail={detail}
        />
      </PageView>
      {dialog === "share" && (
        <ShareAccessSheet
          name={detail.name}
          canManage={canManageAccess}
          idPrefix="share-interface"
          description="Sharing an interface does not share its data. Each person sees the records they can already open."
          effect={(person, level) =>
            `${person} will ${level ? `be able to ${permissionVerbs[level]}` : "lose their direct access to"} ${detail.name}. They still see only the records their own access allows.`
          }
          people={people.data ?? []}
          loading={people.isPending}
          loadError={people.error}
          onRetry={() => void people.refetch()}
          members={detail.members}
          pending={share.isPending}
          onSave={async (actorId, level) => {
            await share.mutateAsync({ actorId, level });
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "delete" && (
        <ConfirmDialog
          destructive
          title={`Delete "${detail.name}"?`}
          description="The interface and all its versions are deleted for good. Its data stays where it is. This cannot be undone."
          confirmLabel="Delete interface"
          pending={remove.isPending}
          error={remove.error}
          errorDescription="Couldn't delete this interface. Try again."
          onClose={() => setDialog(null)}
          onConfirm={() => remove.mutate()}
        />
      )}
    </section>
  );
}

function ActionConfirmation() {
  const { pendingConfirmation, confirm, cancel } = useActions();
  const request = pendingConfirmation?.action.confirm;
  if (!request) return null;
  return (
    <ConfirmDialog
      title={request.title}
      description={request.message}
      confirmLabel={request.confirmLabel ?? "Continue"}
      cancelLabel={request.cancelLabel}
      destructive={request.variant === "danger"}
      onConfirm={confirm}
      onClose={cancel}
    />
  );
}

function InterfaceView({
  organizationId,
  detail,
}: {
  organizationId: string;
  detail: InterfaceDetail;
}) {
  const { store, handlers, run, refresh } = useInterfaceRuntime(organizationId, detail);
  // SAFETY: the server accepted this spec only after checking it against the component catalog.
  const spec = detail.definition.spec as Spec;
  const runError = `interface-run:${detail.entityId}`;
  useEffect(() => {
    if (!run.error) return;
    toast.error(run.error, {
      id: runError,
      action: { label: "Try again", onClick: () => void refresh() },
    });
    return () => void toast.dismiss(runError);
  }, [run.error, runError, refresh]);
  return (
    <div className="@container flex min-w-0 flex-col gap-4" aria-busy={run.running > 0}>
      <StateProvider store={store}>
        <VisibilityProvider>
          <ValidationProvider>
            <ActionProvider handlers={handlers}>
              <InterfaceNetworkContext value={detail.definition.network.hosts}>
                <Renderer spec={spec} registry={interfaceRegistry} loading={run.running > 0} />
              </InterfaceNetworkContext>
              <ActionConfirmation />
            </ActionProvider>
          </ValidationProvider>
        </VisibilityProvider>
      </StateProvider>
    </div>
  );
}
