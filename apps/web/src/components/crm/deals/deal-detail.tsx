import { crmRecordCapabilities } from "@substrate/contracts/access/capabilities";
import { permissionLabels } from "@substrate/contracts/access/levels";

import { useQuery } from "@tanstack/react-query";

import { useState, type ComponentProps } from "react";

import { DealTransition } from "./deal-transition";
import type { getDeal } from "@/api/crm/requests";
import { RecordAttachments } from "@/components/attachments/record-attachments";
import { RecordDiscussion } from "@/components/context/discussions/record-discussion";
import { WorkDiscussions } from "@/components/context/discussions/work-discussions";
import { InteractionRollup } from "@/components/interactions/timeline/interaction-rollup";
import { NotSet, Property } from "@/components/layout/record-section";
import type { RecordChangeDialog } from "@/components/records/changes/record-change-dialog";
import { RecordChangeDialogs } from "@/components/records/changes/record-change-dialogs";
import { FollowUps } from "@/components/records/detail/follow-ups";
import { RecordActivity } from "@/components/records/detail/record-activity";
import {
  RecordDetailView,
  RecordDetailLoading,
} from "@/components/records/detail/record-detail-view";
import { crmResource } from "@/components/records/detail/record-resource";
import { DateProperty } from "@/components/records/properties/date-property";
import { dealAmount, outcomeLabel } from "@/components/records/record-kinds";
import { RelatedPanel } from "@/components/records/related/related-panel";
import { Timestamp } from "@/components/time/timestamp";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { resourceState } from "@/lib/resource-state";
import { crmTimelineOptions, dealOptions } from "@/queries/crm/options";
import { useActiveStages } from "@/queries/crm/stages";
import { useRecordSectionsPending } from "@/queries/records/detail-readiness";
import { useRecordMutation } from "@/queries/records/mutations";
import { ArrowRightLeft } from "lucide-react";

type DealDialog = RecordChangeDialog | "transition";

export function DealDetail({ entityId }: { entityId: string }) {
  const { organizationId } = useWorkspaceScope();
  const query = useQuery(dealOptions(organizationId, entityId));
  const sectionsPending = useRecordSectionsPending(organizationId, entityId);
  const timeline = useQuery({
    ...crmTimelineOptions(organizationId, entityId, "linked", null),
    retryOnMount: false,
  });
  const { pipeline, options: stages } = useActiveStages(organizationId, true);
  const mutation = useRecordMutation(organizationId, "deals");
  const [dialog, setDialog] = useState<DealDialog | null>(null);
  const { data, fallback, staleNotice } = crmResource(query, <RecordDetailLoading kind="deals" />);
  if (!data) return fallback;
  if (sectionsPending || !timeline.isFetched) return <RecordDetailLoading kind="deals" />;
  const { deal, level } = data;
  const archived = !!deal.archivedAt;
  const capabilities = crmRecordCapabilities({ level, archived });
  const stageName = (stageId: string) =>
    resourceState(pipeline).data?.find((stage) => stage.id === stageId)?.name ??
    "Stage unavailable";
  const open = (next: NonNullable<typeof dialog>) => {
    mutation.reset();
    setDialog(next);
  };
  return (
    <>
      <RecordDetailView
        entityId={entityId}
        kind="deals"
        notice={staleNotice}
        name={deal.title}
        summary={deal.summary}
        archived={archived}
        capabilities={capabilities}
        ownerRecord={{
          kind: "deal",
          ownerActorEntityId: deal.ownerActorEntityId,
          version: deal.version,
        }}
        onEdit={() => open("edit")}
        onArchive={() => open("archive")}
        tools={
          capabilities.canEdit
            ? [
                {
                  label: "Move deal",
                  icon: <ArrowRightLeft aria-hidden="true" />,
                  onSelect: () => open("transition"),
                },
              ]
            : []
        }
        properties={<DealProperties data={data} stage={stageName(deal.stageId)} />}
      >
        <RelatedPanel
          entityId={entityId}
          canEdit={capabilities.canEdit}
          renderStructureDescription={(record) =>
            data.contacts.find(
              ({ contact, isPrimary }) => contact.entityId === record.entityId && isPrimary,
            )
              ? "Primary contact"
              : undefined
          }
        />
        <FollowUps entityId={entityId} canCreate={capabilities.canEdit} />
        <InteractionRollup entityId={entityId} initialMode="linked" />
        <RecordAttachments entityType="deal" entityId={entityId} canEdit={capabilities.canEdit} />
        <RecordDiscussion entityId={entityId} archived={archived} />
        <WorkDiscussions entityId={entityId} sourceType="deal" />
        <RecordActivity entityId={entityId} />
      </RecordDetailView>
      <DealDialogs
        dialog={dialog}
        data={data}
        stages={stages}
        mutation={mutation}
        onClose={() => setDialog(null)}
      />
    </>
  );
}

function DealDialogs({
  dialog,
  data: { deal, company, contacts: participants },
  stages,
  mutation,
  onClose,
}: {
  dialog: DealDialog | null;
  data: Awaited<ReturnType<typeof getDeal>>;
  stages: ComponentProps<typeof DealTransition>["stages"];
  mutation: ReturnType<typeof useRecordMutation>;
  onClose: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  if (!dialog) return null;
  if (dialog === "transition")
    return (
      <DealTransition
        stageId={deal.stageId}
        outcome={deal.outcome}
        lostReason={deal.lostReason}
        stages={stages}
        pending={mutation.isPending}
        error={mutation.error}
        onClose={onClose}
        onSubmit={(stageId, outcome, lostReason, requestId) =>
          mutation.mutate(
            {
              action: "transitionDeal",
              organizationId,
              entityId: deal.entityId,
              expectedVersion: deal.version,
              stageId,
              outcome,
              lostReason,
              requestId,
            },
            { onSuccess: onClose },
          )
        }
      />
    );
  const primaryContact = participants.find((entry) => entry.isPrimary)?.contact;
  return (
    <RecordChangeDialogs
      dialog={dialog}
      kind="deals"
      entityId={deal.entityId}
      name={deal.title}
      archived={!!deal.archivedAt}
      record={{
        ...deal,
        companyName: company?.name,
        contactEntityIds: participants.map(({ contact }) => contact.entityId),
        primaryContactEntityId: primaryContact?.entityId ?? null,
        primaryContactName: primaryContact?.displayName,
      }}
      onClose={onClose}
    />
  );
}

function DealProperties({
  data: { deal, level },
  stage,
}: {
  data: Awaited<ReturnType<typeof getDeal>>;
  stage: string;
}) {
  return (
    <>
      <Property label="Stage">{stage}</Property>
      <Property label="Outcome">{outcomeLabel(deal.outcome)}</Property>
      <Property label="Amount">
        {deal.amount === null ? <NotSet /> : dealAmount(deal.amount, deal.currency)}
      </Property>
      <Property label="Expected close">
        <DateProperty label="Expected close" value={deal.expectedCloseDate} />
      </Property>
      {deal.closedAt && (
        <Property label="Actual close">
          <Timestamp value={deal.closedAt} format="datetime" />
        </Property>
      )}
      {deal.lostReason && <Property label="Lost reason">{deal.lostReason}</Property>}
      <Property label="Access">{permissionLabels[level]}</Property>
    </>
  );
}
