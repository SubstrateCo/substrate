import { useQuery } from "@tanstack/react-query";

import { Text } from "@/components/ui/text";
import { formatDateTime } from "@/features/records/format";
import { recordRequests } from "@/features/records/requests";
import { DetailSection, Row } from "@/features/records/ui/rows";
import { SectionQuery } from "@/features/records/ui/states";
import { appHref, asHref } from "@/features/workspace/routes";
import { useWorkspaceApps } from "@/features/workspace/use-workspace-apps";
import { queryKeys, type QueryScope } from "@/queries/keys";
import { router } from "expo-router";

/** Opens the event in the Calendar app, which checks access to it. */
export function openCalendarConnection(entityId: string) {
  router.push(asHref(appHref("calendar", { eventId: entityId })));
}

export function CalendarSource({
  scope,
  interactionId,
}: {
  scope: QueryScope;
  interactionId: string;
}) {
  const apps = useWorkspaceApps(scope);
  const query = useQuery({
    queryKey: [...queryKeys.detail(scope, "interactions", interactionId), "calendar-source"],
    queryFn: ({ signal }) =>
      recordRequests.interactionSources(scope.organizationId, [interactionId], { signal }),
    enabled: apps.enabled("calendar"),
    retry: false,
  });
  const source = query.data?.[interactionId];
  return (
    <DetailSection title="Source calendar event">
      {!apps.enabled("calendar") ? (
        <Text className="px-4 py-3 text-sm text-muted-foreground">
          Calendar is not enabled in this workspace.
        </Text>
      ) : (
        <SectionQuery
          pending={query.isPending}
          error={query.error}
          noun="source event"
          onRetry={() => void query.refetch()}
          emptyText={source ? null : "The source event was removed or you cannot read it."}
        >
          {source ? (
            <Row
              title={source.title || "Untitled meeting"}
              subtitle={formatDateTime(source.startsAt)}
              chevron
              onPress={() => openCalendarConnection(source.entityId)}
            />
          ) : null}
        </SectionQuery>
      )}
    </DetailSection>
  );
}
