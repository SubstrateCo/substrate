import { crmRecordCapabilities } from "@substrate/contracts/access/capabilities";
import { permissionLabels } from "@substrate/contracts/access/levels";
import { dealTransitionFormSchema, toDealTransitionInput } from "@substrate/contracts/crm/forms";

import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import type { getDeal } from "@/api/crm/requests";
import { RecordAttachments } from "@/components/attachments/record-attachments";
import { RecordDiscussion } from "@/components/context/discussions/record-discussion";
import { WorkDiscussions } from "@/components/context/discussions/work-discussions";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { FormTextField } from "@/components/forms/form-text-field";
import { SelectField } from "@/components/forms/select-field";
import { InteractionRollup } from "@/components/interactions/timeline/interaction-history";
import { NotSet, Property } from "@/components/layout/record-section";
import { PageSheet } from "@/components/layout/sheet/page-sheet";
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
import { dealAmount, outcomeLabel, outcomeOptions } from "@/components/records/record-kinds";
import { RelatedPanel } from "@/components/records/related/related-panel";
import { Timestamp } from "@/components/time/timestamp";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { resourceState } from "@/lib/resource-state";
import { useReadRecordNotifications } from "@/queries/context/notifications/mutations";
import { crmTimelineOptions, dealOptions } from "@/queries/crm/options";
import { useActiveStages } from "@/queries/crm/stages";
import { useRecordSectionsPending } from "@/queries/records/detail-readiness";
import { useRecordMutation } from "@/queries/records/mutations";
import { ArrowRightLeft } from "lucide-react";

type Deal = Awaited<ReturnType<typeof getDeal>>;

export function CrmRecordSheet({
  record,
  onClose,
}: {
  record: { kind: "deal"; entityId: string } | null;
  onClose: () => void;
}) {
  return (
    <PageSheet
      open={!!record}
      label="Deal"
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {record && <DealDetail key={record.entityId} entityId={record.entityId} />}
    </PageSheet>
  );
}

export function DealDetail({ entityId }: { entityId: string }) {
  const { organizationId } = useWorkspaceScope();
  const query = useQuery(dealOptions(organizationId, entityId));
  useReadRecordNotifications(organizationId, entityId, !!query.data);
  const sectionsPending = useRecordSectionsPending(organizationId, entityId);
  const timeline = useQuery({
    ...crmTimelineOptions(organizationId, entityId, "linked", null),
    retryOnMount: false,
  });
  const { pipeline, options: stages } = useActiveStages(organizationId, true);
  const mutation = useRecordMutation(organizationId, "deals");
  const [dialog, setDialog] = useState<RecordChangeDialog | "transition" | null>(null);
  const { data, fallback, staleNotice } = crmResource(query, <RecordDetailLoading kind="deals" />);
  if (!data) return fallback;
  if (sectionsPending || !timeline.isFetched) return <RecordDetailLoading kind="deals" />;
  const { deal, level, company, contacts: participants } = data;
  const archived = !!deal.archivedAt;
  const capabilities = crmRecordCapabilities({ level, archived });
  const stageName = (stageId: string) =>
    resourceState(pipeline).data?.find((stage) => stage.id === stageId)?.name ??
    "Stage unavailable";
  const open = (next: NonNullable<typeof dialog>) => {
    mutation.reset();
    setDialog(next);
  };
  const close = () => setDialog(null);
  const primaryContact = participants.find((entry) => entry.isPrimary)?.contact;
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
        properties={
          <>
            <Property label="Stage">{stageName(deal.stageId)}</Property>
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
        }
      >
        <RelatedPanel
          entityId={entityId}
          canEdit={capabilities.canEdit}
          renderStructureDescription={(record) =>
            participants.find(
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
      {dialog === "transition" && (
        <DealTransition deal={deal} stages={stages} mutation={mutation} onClose={close} />
      )}
      {dialog && dialog !== "transition" && (
        <RecordChangeDialogs
          dialog={dialog}
          kind="deals"
          entityId={deal.entityId}
          name={deal.title}
          archived={archived}
          record={{
            ...deal,
            companyName: company?.name,
            contactEntityIds: participants.map(({ contact }) => contact.entityId),
            primaryContactEntityId: primaryContact?.entityId ?? null,
            primaryContactName: primaryContact?.displayName,
          }}
          onClose={close}
        />
      )}
    </>
  );
}

function DealTransition({
  deal,
  stages,
  mutation,
  onClose,
}: {
  deal: Deal["deal"];
  stages: { value: string; label: string }[];
  mutation: ReturnType<typeof useRecordMutation>;
  onClose: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const [requestId] = useState(() => crypto.randomUUID());
  const form = useForm({
    defaultValues: {
      stageId: deal.stageId,
      outcome: deal.outcome,
      lostReason: deal.lostReason ?? "",
    },
    validationLogic: revalidateLogic({ mode: "blur", modeAfterSubmission: "change" }),
    validators: { onDynamic: dealTransitionFormSchema },
    onSubmit: ({ value }) => {
      const input = toDealTransitionInput(value);
      mutation.mutate(
        {
          action: "transitionDeal",
          organizationId,
          entityId: deal.entityId,
          expectedVersion: deal.version,
          stageId: input.stageId,
          outcome: input.outcome,
          lostReason: input.lostReason,
          requestId,
        },
        { onSuccess: onClose },
      );
    },
  });
  return (
    <FormDialog
      title="Move deal"
      description="Stage and outcome changes are recorded in this deal’s history. Reopening removes it from current closed-period results."
      saveLabel="Move deal"
      pending={mutation.isPending}
      error={mutation.error}
      errorDescription="Couldn’t move this deal. It may have changed. Refresh and try again."
      onClose={onClose}
      onSubmit={() => void form.handleSubmit()}
    >
      <form.Field name="stageId">
        {(field) => (
          <SelectField
            label="Stage"
            value={field.state.value}
            onChange={(value) => field.handleChange(value)}
            onBlur={field.handleBlur}
            errors={field.state.meta.errors}
            options={stages}
          />
        )}
      </form.Field>
      <form.Field name="outcome">
        {(field) => (
          <SelectField
            label="Outcome"
            value={field.state.value}
            onChange={(value) => field.handleChange(value)}
            onBlur={field.handleBlur}
            options={outcomeOptions}
          />
        )}
      </form.Field>
      <form.Subscribe selector={(state) => state.values.outcome === "lost"}>
        {(lost) =>
          lost && (
            <form.Field name="lostReason">
              {(field) => (
                <FormTextField
                  field={field}
                  id="crm-lost-reason"
                  label="Lost reason"
                  multiline
                  aria-required
                  maxLength={2000}
                />
              )}
            </form.Field>
          )
        }
      </form.Subscribe>
    </FormDialog>
  );
}
