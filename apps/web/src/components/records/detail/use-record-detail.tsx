import { useQuery, type UseQueryResult } from "@tanstack/react-query";

import { useState } from "react";

import type { RecordChangeDialog } from "@/components/records/changes/record-change-dialog";
import { RecordDetailLoading } from "@/components/records/detail/record-detail-layout";
import { useFollowUps } from "@/components/records/detail/use-follow-ups";
import { singularLabels, type CrmKind } from "@/components/records/record-kinds";
import { CrmResourceFallback } from "@/components/records/record-resource-state";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { resourceState } from "@/lib/resource-state";
import { crmTimelineOptions } from "@/queries/crm/options";
import { useRecordSectionsPending } from "@/queries/records/detail-readiness";

// Include participants' interactions by default; the scope filter can narrow to explicit links.
export const interactionScope = "participants";

export function useRollupReady(organizationId: string, entityId: string) {
  return useQuery({
    ...crmTimelineOptions(organizationId, entityId, interactionScope, null),
    retryOnMount: false,
  }).isFetched;
}

export function useRecordDetail<T>(
  kind: CrmKind,
  organizationId: string,
  entityId: string,
  query: UseQueryResult<T>,
  historyReady: boolean,
  reset?: () => void,
) {
  const apps = useOrganizationApps();
  const followUps = useFollowUps(organizationId, entityId);
  // Deals show their company and contacts as properties instead of a structure panel.
  const pending = useRecordSectionsPending(organizationId, entityId, kind !== "deals", true, {
    discussion: true,
    relatedContext: true,
    followUpsPending: followUps.pending,
    meetingsOf: kind === "contacts" && apps.enabled("calendar") ? entityId : undefined,
  });
  const loading = <RecordDetailLoading label={kind} />;
  const { data } = resourceState(query);
  const [dialog, setDialog] = useState<
    RecordChangeDialog | "interaction" | "affiliation" | "transition" | null
  >(null);
  const open = (next: NonNullable<typeof dialog>) => {
    reset?.();
    setDialog(next);
  };
  const close = () => setDialog(null);
  return {
    data: pending || !historyReady ? undefined : data,
    fallback: data ? (
      loading
    ) : (
      <CrmResourceFallback
        record
        recordLabel={kind === "deals" ? undefined : singularLabels[kind]}
        pending={query.isPending}
        error={query.error}
        loading={loading}
        onRetry={() => void query.refetch()}
      />
    ),
    detail: { entityId, kind, followUps, dialog, open, close },
  };
}
