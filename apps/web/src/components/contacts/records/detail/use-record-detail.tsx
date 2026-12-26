import type { UseQueryResult } from "@tanstack/react-query";

import { useState } from "react";

import { useFollowUps } from "./use-follow-ups";
import { singularLabels, type ContactKind } from "@/components/contacts/records/record-kinds";
import { RecordDetailLoading } from "@/components/records/detail/record-detail-layout";
import { RecordResourceFallback } from "@/components/records/record-resource-state";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { resourceState } from "@/lib/resource-state";
import { useRecordSectionsPending } from "@/queries/records/detail-readiness";

export function useRecordDetail<T>(
  kind: ContactKind,
  organizationId: string,
  entityId: string,
  query: UseQueryResult<T>,
) {
  const apps = useOrganizationApps();
  const followUps = useFollowUps(organizationId, entityId);
  const pending = useRecordSectionsPending(organizationId, entityId, true, true, {
    discussion: true,
    relatedContext: true,
    followUpsPending: followUps.pending,
    meetingsOf: kind === "contacts" && apps.enabled("calendar") ? entityId : undefined,
  });
  const loading = <RecordDetailLoading label={kind} />;
  const { data } = resourceState(query);
  const [dialog, setDialog] = useState<"edit" | "archive" | "affiliation" | null>(null);
  const open = (next: NonNullable<typeof dialog>) => {
    setDialog(next);
  };
  const close = () => setDialog(null);
  return {
    data: pending ? undefined : data,
    fallback: data ? (
      loading
    ) : (
      <RecordResourceFallback
        record
        recordLabel={singularLabels[kind]}
        pending={query.isPending}
        error={query.error}
        loading={loading}
        onRetry={() => void query.refetch()}
      />
    ),
    detail: { entityId, kind, followUps, dialog, open, close },
  };
}
