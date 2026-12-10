import { permissionVerbs, type PermissionLevel } from "@substrate/contracts/access/levels";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";

import { useEffect, useState } from "react";

import { interfaceRegistry } from "./catalog/registry";
import { useInterfaceRuntime } from "./use-interface-runtime";
import {
  mutateInterfaces,
  type InterfaceDetail,
  type InterfaceResponse,
} from "@/api/interfaces/requests";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import { MoreActionsTrigger } from "@/components/layout/actions/more-actions-trigger";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import {
  CollectionToolbar,
  PageContent,
  PageLayout,
  PageSection,
} from "@/components/layout/page-layout";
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
import { formatDateTime } from "@/lib/format/date";
import { interfaceLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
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
  RefreshCw,
  Search,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import { toast } from "sonner";

export function InterfacesWorkspace({
  interfaceId,
  query,
}: {
  interfaceId?: string;
  query: string;
}) {
  const { organizationId } = useWorkspaceScope();
  const navigate = useNavigate({ from: "/interfaces/" });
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
              {(data) => (
                <InterfaceList
                  organizationId={organizationId}
                  interfaces={data}
                  query={query}
                  onQueryChange={(value) =>
                    void navigate({
                      search: (previous) => ({ ...previous, search: value || undefined }),
                      replace: true,
                      resetScroll: false,
                    })
                  }
                />
              )}
            </ResourceBoundary>
          )}
        </PageSection>
      </PageContent>
    </PageLayout>
  );
}

function InterfaceList({
  organizationId,
  interfaces,
  query,
  onQueryChange,
}: {
  organizationId: string;
  interfaces: { entityId: string; name: string; description: string; updatedAt: string }[];
  query: string;
  onQueryChange: (value: string) => void;
}) {
  const search = query.trim().toLocaleLowerCase();
  const matches = interfaces.filter((item) =>
    `${item.name} ${item.description}`.toLocaleLowerCase().includes(search),
  );

  if (!interfaces.length) {
    return (
      <ContentNotice
        icon={LayoutDashboard}
        title="No interfaces yet"
        description="Ask an agent to build one. For example: “Make me a dashboard of open deals by stage, with a button to mark one won.”"
      />
    );
  }

  return (
    <PageSection>
      <CollectionToolbar
        search={{
          label: "Search interfaces",
          placeholder: "Search interfaces",
          value: query,
          onChange: onQueryChange,
        }}
      />
      {matches.length ? (
        <ul aria-label="Interfaces" className="grid gap-2">
          {matches.map((item) => (
            <li key={item.entityId}>
              <Item asChild variant="outline">
                <Link {...interfaceLink(organizationId, item.entityId)}>
                  <ItemMedia variant="icon">
                    <LayoutDashboard aria-hidden="true" />
                  </ItemMedia>
                  <ItemContent className="min-w-0">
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
      ) : (
        <ContentNotice
          icon={Search}
          title="No matching interfaces"
          description="Try a different name or keyword."
        />
      )}
    </PageSection>
  );
}

function InterfacePane({
  organizationId,
  response,
}: {
  organizationId: string;
  response: InterfaceResponse;
}) {
  const detail = response.interface;
  const hosts = detail.definition.network.hosts;
  const client = useQueryClient();
  const [reloads, setReloads] = useState(0);
  const [sharing, setSharing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const navigate = useNavigate();
  // Read only while the share sheet is open: no other view shows the workspace's people.
  const people = useQuery({
    ...interfacePeopleQueryOptions(organizationId, detail.entityId),
    enabled: sharing,
  });
  const share = useMutation({
    mutationFn: (input: { actorId: string; level: PermissionLevel | null }) =>
      mutateInterfaces({
        data: {
          action: "shareInterface",
          organizationId,
          requestId: crypto.randomUUID(),
          interfaceId: detail.entityId,
          actorEntityId: input.actorId,
          level: input.level,
        },
      }),
    // Sharing changes only this interface's members.
    onSettled: () =>
      client.invalidateQueries({
        queryKey: interfaceQueryOptions(organizationId, detail.entityId).queryKey,
      }),
  });
  const remove = useMutation({
    mutationFn: () =>
      mutateInterfaces({
        data: { action: "deleteInterface", organizationId, interfaceId: detail.entityId },
      }),
    // Leaves the deleted interface for the list, and drops what was cached of it without reading
    // it again.
    onSuccess: async () => {
      const list = interfacesQueryOptions(organizationId).queryKey;
      client.setQueryData(list, (interfaces) =>
        interfaces?.filter((item) => item.entityId !== detail.entityId),
      );
      setDeleting(false);
      await navigate(interfaceLink(organizationId));
      client.removeQueries({
        queryKey: interfaceQueryOptions(organizationId, detail.entityId).queryKey,
        exact: true,
      });
      client.removeQueries({
        queryKey: interfacePeopleQueryOptions(organizationId, detail.entityId).queryKey,
        exact: true,
      });
      await client.invalidateQueries({ queryKey: list });
    },
  });
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-6" aria-label={detail.name}>
      <PageHeader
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
                    Runs on this device with your access. Each person sees only the records they can
                    open.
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
                setSharing(true);
              }}
            >
              {detail.level === "owner" ? (
                <UserPlus aria-hidden="true" />
              ) : (
                <Users aria-hidden="true" />
              )}
              {detail.level === "owner" ? "Share" : "View access"}
            </Button>
            {detail.level === "owner" && (
              <DropdownMenu>
                <MoreActionsTrigger />
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => {
                      remove.reset();
                      setDeleting(true);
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
      <InterfaceView
        key={`${detail.entityId}:${detail.version}:${reloads}`}
        organizationId={organizationId}
        detail={detail}
      />
      {sharing && (
        <ShareAccessSheet
          name={detail.name}
          canManage={detail.level === "owner"}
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
          onClose={() => setSharing(false)}
        />
      )}
      {deleting && (
        <ConfirmDialog
          destructive
          title={`Delete "${detail.name}"?`}
          description="The interface and all its versions are deleted for good. Its data stays where it is. This cannot be undone."
          confirmLabel="Delete interface"
          pending={remove.isPending}
          error={remove.error}
          errorDescription="Couldn't delete this interface. Try again."
          onClose={() => setDeleting(false)}
          onConfirm={() => remove.mutate()}
        />
      )}
    </section>
  );
}

/** A confirmation the spec asked for before an action, in the app's own dialog. */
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

/**
 * Renders one interface version and runs its scripts on this device. Mount it with a key per
 * version so a new version starts from its own state.
 */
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
  // A script fails after the interface has rendered, so its error is a toast, not a banner.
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
              <Renderer spec={spec} registry={interfaceRegistry} loading={run.running > 0} />
              <ActionConfirmation />
            </ActionProvider>
          </ValidationProvider>
        </VisibilityProvider>
      </StateProvider>
    </div>
  );
}
