import { ApiError } from "@substrate/contracts/http-result";
import type { InterfaceSnapshot } from "@substrate/contracts/interfaces";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { useEffect, useState } from "react";

import { InterfaceShareSheet } from "./interface-share-sheet";
import { InterfaceRenderer } from "./renderer";
import { isAccessFailure } from "@/api/access-failure";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ContentNotice } from "@/components/feedback/content-notice";
import { InlineNotice } from "@/components/feedback/inline-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { PageMobileBackButton, PageView } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { PageSheet, PageSheetBody, PageSheetHeader } from "@/components/layout/sheet/page-sheet";
import { RelatedPanel } from "@/components/records/related/related-panel";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { interfaceLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import {
  interfaceSnapshotQueryOptions,
  interfacesQueryOptions,
} from "@/queries/interfaces/options";
import { queryKeys } from "@/queries/keys";
import { Info, LockKeyhole, RefreshCw, TriangleAlert, UserPlus } from "lucide-react";

export function InterfaceDetailPane({
  organizationId,
  interfaceId,
}: {
  organizationId: string;
  interfaceId: string;
}) {
  const client = useQueryClient();
  const resource = useQuery(interfaceSnapshotQueryOptions(organizationId, interfaceId));
  const state = resourceState(resource);
  const accessRevoked = isAccessFailure(resource.error);

  useEffect(() => {
    if (!accessRevoked) return;
    client.removeQueries({
      queryKey: [...queryKeys.interfaces(organizationId), "share-preview", interfaceId],
    });
    void client.invalidateQueries({
      queryKey: interfacesQueryOptions(organizationId).queryKey,
    });
  }, [accessRevoked, client, interfaceId, organizationId]);

  if (state.data === undefined) {
    if (state.status === "loading") {
      return (
        <PageView
          header={
            <PageHeader
              leading={<PageMobileBackButton label="Back to interfaces" />}
              mobileSearch
              title="Interface"
            />
          }
        >
          <LoadingState label="Loading interface" />
        </PageView>
      );
    }

    if (state.status === "unavailable") {
      const restrictedMessage =
        state.error instanceof ApiError && state.error.code === "FORBIDDEN" && state.error.message
          ? state.error.message
          : "This interface was removed or you no longer have access to it or its required data sources.";
      return (
        <PageView
          header={
            <PageHeader
              leading={<PageMobileBackButton label="Back to interfaces" />}
              mobileSearch
              title="Interface"
            />
          }
        >
          <ContentNotice
            icon={LockKeyhole}
            title="Interface unavailable"
            description={restrictedMessage}
            action={
              <Button variant="outline" size="sm" asChild>
                <Link {...interfaceLink(organizationId)}>All interfaces</Link>
              </Button>
            }
          />
        </PageView>
      );
    }

    const errorDescription =
      state.error instanceof ApiError && state.error.message
        ? state.error.message
        : "We couldn’t load this interface. Please try again.";
    return (
      <PageView
        header={
          <PageHeader
            leading={<PageMobileBackButton label="Back to interfaces" />}
            mobileSearch
            title="Interface"
          />
        }
      >
        <ErrorState
          title="Couldn’t load interface"
          description={errorDescription}
          onRetry={() => void resource.refetch()}
        />
      </PageView>
    );
  }

  return (
    <InterfaceSnapshotView
      organizationId={organizationId}
      snapshot={state.data}
      refreshing={resource.isFetching}
      renderEpoch={resource.dataUpdatedAt}
      onRefresh={() => void resource.refetch()}
    />
  );
}

function InterfaceSnapshotView({
  organizationId,
  snapshot,
  refreshing,
  renderEpoch,
  onRefresh,
}: {
  organizationId: string;
  snapshot: InterfaceSnapshot;
  refreshing: boolean;
  renderEpoch: number;
  onRefresh: () => void;
}) {
  const desktop = useMinWidth("md");
  const [sheet, onSheetChange] = useState<"share" | "details" | null>(null);
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col" aria-label={snapshot.name}>
      <PageView
        header={
          <PageHeader
            leading={<PageMobileBackButton label="Back to interfaces" />}
            title={snapshot.name}
            description={snapshot.description || undefined}
            actions={
              <>
                <IconAction label="Refresh" disabled={refreshing} onClick={onRefresh}>
                  <RefreshCw aria-hidden="true" />
                </IconAction>
                {desktop ? (
                  <>
                    <Button variant="outline" size="sm" onClick={() => onSheetChange("details")}>
                      <Info aria-hidden="true" />
                      Details
                    </Button>
                    {snapshot.canShare && (
                      <Button variant="outline" size="sm" onClick={() => onSheetChange("share")}>
                        <UserPlus aria-hidden="true" />
                        Share
                      </Button>
                    )}
                  </>
                ) : (
                  <>
                    <IconAction label="Details" onClick={() => onSheetChange("details")}>
                      <Info aria-hidden="true" />
                    </IconAction>
                    {snapshot.canShare && (
                      <IconAction label="Share" onClick={() => onSheetChange("share")}>
                        <UserPlus aria-hidden="true" />
                      </IconAction>
                    )}
                  </>
                )}
              </>
            }
          />
        }
      >
        <div className="flex min-w-0 flex-col gap-4" aria-busy={refreshing}>
          {snapshot.unavailableSources.length > 0 && (
            <InlineNotice icon={TriangleAlert} tone="warning">
              Some optional data sources are unavailable ({snapshot.unavailableSources.join(", ")}).
              Showing a limited view based on your current access.
            </InlineNotice>
          )}
          <InterfaceRenderer
            key={`${snapshot.interfaceId}:${snapshot.version}:${renderEpoch}`}
            root={snapshot.root}
          />
        </div>
      </PageView>
      <PageSheet
        open={sheet === "details"}
        onOpenChange={(open) => onSheetChange(open ? "details" : null)}
        label="Interface details"
      >
        <PageSheetHeader title="Interface details" />
        <PageSheetBody>
          <div className="flex min-w-0 flex-col gap-8">
            <div className="grid gap-2">
              <Heading level={2} variant="record">
                {snapshot.name}
              </Heading>
              {snapshot.description && (
                <p className="text-sm text-muted-foreground">{snapshot.description}</p>
              )}
              <p className="text-xs text-muted-foreground">Version {snapshot.version}</p>
              <p className="text-sm text-muted-foreground">
                Rendered on the server with your current access. Read-only; no scripts run on your
                device.
              </p>
            </div>
            <RelatedPanel entityId={snapshot.interfaceId} />
          </div>
        </PageSheetBody>
      </PageSheet>
      {snapshot.canShare && sheet === "share" && (
        <InterfaceShareSheet
          organizationId={organizationId}
          interfaceId={snapshot.interfaceId}
          name={snapshot.name}
          onClose={() => onSheetChange(null)}
        />
      )}
    </section>
  );
}
