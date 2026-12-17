import { crmRecordCapabilities } from "@substrate/contracts/access/capabilities";
import { permissionLabels } from "@substrate/contracts/access/levels";
import { dealTransitionFormSchema, toDealTransitionInput } from "@substrate/contracts/crm/forms";

import { revalidateLogic, useForm } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import type { getDeal } from "@/api/crm/requests";
import { RecordChangeDialogs } from "@/components/crm-records/changes/record-change-dialogs";
import { RecordDetail } from "@/components/crm-records/detail/record-detail";
import { useRecordDetail, useRollupReady } from "@/components/crm-records/detail/use-record-detail";
import { dealAmount, outcomeLabel, outcomeOptions } from "@/components/crm-records/record-kinds";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { FormTextField } from "@/components/forms/form-text-field";
import { SelectField } from "@/components/forms/select-field";
import { RecordOverlayLink } from "@/components/interactions/interaction-link";
import { NotSet, Property } from "@/components/layout/record-section";
import { PageSheet } from "@/components/layout/sheet/page-sheet";
import { DateProperty } from "@/components/records/properties/date-property";
import { Timestamp } from "@/components/time/timestamp";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { resourceState } from "@/lib/resource-state";
import { useReadRecordNotifications } from "@/queries/context/notifications/mutations";
import { useCrmMutation } from "@/queries/crm/mutations";
import { dealOptions } from "@/queries/crm/options";
import { useActiveStages } from "@/queries/crm/stages";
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
  const ready = useRollupReady(organizationId, entityId);
  const { pipeline, options: stages } = useActiveStages(organizationId, true);
  const mutation = useCrmMutation(organizationId);
  const { data, fallback, detail } = useRecordDetail(
    "deals",
    organizationId,
    entityId,
    query,
    ready,
    mutation.reset,
  );
  if (!data) return fallback;
  const { dialog, open, close } = detail;
  const { deal, level, company, contacts: participants } = data;
  const archived = !!deal.archivedAt;
  const capabilities = crmRecordCapabilities({ level, archived });
  const stageName = (stageId: string) =>
    resourceState(pipeline).data?.find((stage) => stage.id === stageId)?.name ??
    "Stage unavailable";
  const primaryContact = participants.find((entry) => entry.isPrimary)?.contact;
  const contacts = [...participants].sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary));
  return (
    <>
      <RecordDetail
        {...detail}
        renderChanges={(dialog, onClose) => (
          <RecordChangeDialogs
            dialog={dialog}
            kind="deals"
            entityId={entityId}
            name={deal.title}
            archived={archived}
            onClose={onClose}
            record={{
              ...deal,
              companyName: company?.name,
              contactEntityIds: participants.map(({ contact }) => contact.entityId),
              primaryContactEntityId: primaryContact?.entityId ?? null,
              primaryContactName: primaryContact?.displayName,
            }}
          />
        )}
        name={deal.title}
        summary={deal.summary}
        archived={archived}
        capabilities={capabilities}
        ownerRecord={{
          kind: "deal",
          ownerActorEntityId: deal.ownerActorEntityId,
          version: deal.version,
        }}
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
            {/* Every deal on the board is open; the outcome says something once it closes. */}
            {deal.outcome !== "open" && (
              <Property label="Outcome">{outcomeLabel(deal.outcome)}</Property>
            )}
            <Property label="Amount">
              {deal.amount === null ? <NotSet /> : dealAmount(deal.amount, deal.currency)}
            </Property>
            <Property label="Expected close">
              <DateProperty label="Expected close" value={deal.expectedCloseDate} />
            </Property>
            <Property label="Company">
              {company ? (
                <RecordOverlayLink
                  entityId={company.entityId}
                  className="truncate underline-offset-4 hover:underline"
                >
                  {company.name}
                </RecordOverlayLink>
              ) : (
                <NotSet />
              )}
            </Property>
            <Property label={contacts.length === 1 ? "Contact" : "Contacts"}>
              {contacts.length ? (
                <span className="flex flex-wrap gap-x-2 gap-y-1">
                  {contacts.map(({ contact, isPrimary }) => (
                    <RecordOverlayLink
                      key={contact.entityId}
                      entityId={contact.entityId}
                      className="underline-offset-4 hover:underline"
                      aria-label={isPrimary ? `${contact.displayName}, primary contact` : undefined}
                    >
                      {contact.displayName}
                    </RecordOverlayLink>
                  ))}
                </span>
              ) : (
                <NotSet />
              )}
            </Property>
            {deal.closedAt && (
              <Property label="Actual close">
                <Timestamp value={deal.closedAt} format="datetime" />
              </Property>
            )}
            {deal.lostReason && <Property label="Lost reason">{deal.lostReason}</Property>}
            {/* Editors see their access in Share; only a read-only viewer needs the reason here. */}
            {!capabilities.canEdit && <Property label="Access">{permissionLabels[level]}</Property>}
          </>
        }
      />
      {dialog === "transition" && (
        <DealTransition deal={deal} stages={stages} mutation={mutation} onClose={close} />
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
  mutation: ReturnType<typeof useCrmMutation>;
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
