import { crmRecordCapabilities } from "@substrate/contracts/access/capabilities";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { RecordAttachments } from "@/components/attachments/record-attachments";
import { RecordDiscussion } from "@/components/context/discussions/record-discussion";
import { WorkDiscussions } from "@/components/context/discussions/work-discussions";
import { InteractionRollup } from "@/components/interactions/timeline/interaction-history";
import { NotSet, Property } from "@/components/layout/record-section";
import { DomainLink } from "@/components/links/domain-link";
import { RecordActivity } from "@/components/records/activity/record-activity";
import type { RecordChangeDialog } from "@/components/records/changes/record-change-dialog";
import { RecordChangeDialogs } from "@/components/records/changes/record-change-dialogs";
import { FollowUps } from "@/components/records/detail/follow-ups";
import {
  RecordDetailView,
  RecordDetailLoading,
} from "@/components/records/detail/record-detail-view";
import { crmResource } from "@/components/records/detail/record-resource";
import { useFollowUpIds, useFollowUpsEnabled } from "@/components/records/detail/use-follow-ups";
import { RelatedPanel } from "@/components/records/related/related-panel";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { companyOptions } from "@/queries/contacts/options";
import { crmTimelineOptions } from "@/queries/crm/options";
import { useRecordSectionsPending } from "@/queries/records/detail-readiness";

/** A customer business. Every member reads and edits it, like a contact. */
export function CompanyDetail({ entityId }: { entityId: string }) {
  const { organizationId } = useWorkspaceScope();
  const query = useQuery(companyOptions(organizationId, entityId));
  const followUps = useFollowUpsEnabled();
  const sectionsPending = useRecordSectionsPending(organizationId, entityId, true, true, {
    discussion: true,
    relatedContext: true,
    followUps,
  });
  const followUpIds = useFollowUpIds(entityId);
  const timeline = useQuery({
    ...crmTimelineOptions(organizationId, entityId, "participants", null),
    retryOnMount: false,
  });
  const [dialog, setDialog] = useState<RecordChangeDialog | null>(null);
  const { data, fallback } = crmResource(
    query,
    <RecordDetailLoading kind="companies" />,
    "company",
  );
  if (!data) return fallback;
  if (sectionsPending || !timeline.isFetched) return <RecordDetailLoading kind="companies" />;
  const { company, contacts, level } = data;
  const archived = !!company.archivedAt;
  const capabilities = crmRecordCapabilities({ level, archived });
  return (
    <>
      <RecordDetailView
        entityId={entityId}
        kind="companies"
        name={company.name}
        summary={company.summary}
        archived={archived}
        capabilities={capabilities}
        onEdit={() => setDialog("edit")}
        onArchive={() => setDialog("archive")}
        properties={
          <>
            <Property label="Domain">{company.domain || <NotSet />}</Property>
            <Property label="Website">
              {company.website ? (
                <DomainLink variant="quiet" href={company.website} className="min-w-0 truncate">
                  {company.website}
                </DomainLink>
              ) : (
                <NotSet />
              )}
            </Property>
          </>
        }
      >
        <RelatedPanel
          entityId={entityId}
          show="structure"
          structureTitle="People and deals"
          renderStructureDescription={(record) => {
            const entry = contacts.find(({ contact }) => contact.entityId === record.entityId);
            return (
              (entry &&
                [entry.affiliation.title, entry.affiliation.isPrimary ? "Primary company" : ""]
                  .filter(Boolean)
                  .join(" · ")) ||
              undefined
            );
          }}
        />
        <FollowUps entityId={entityId} canCreate={capabilities.canEdit} />
        <InteractionRollup entityId={entityId} initialMode="participants" />
        <RecordAttachments
          entityType="company"
          entityId={entityId}
          canEdit={capabilities.canEdit}
        />
        <RecordDiscussion entityId={entityId} archived={archived} />
        <WorkDiscussions entityId={entityId} sourceType="company" />
        <RelatedPanel
          entityId={entityId}
          show="links"
          canEdit={capabilities.canEdit}
          excludeLinkIds={followUpIds}
        />
        <RecordActivity entityId={entityId} />
      </RecordDetailView>
      {dialog && (
        <RecordChangeDialogs
          dialog={dialog}
          kind="companies"
          entityId={entityId}
          name={company.name}
          archived={archived}
          record={company}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
}
