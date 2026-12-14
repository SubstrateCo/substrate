import { localDateTime, toInteractionInput } from "@substrate/contracts/context/interaction-forms";
import type { InteractionKind } from "@substrate/contracts/context/interactions";

import { useId, type ReactNode } from "react";

import {
  interactionKindOptions,
  useInteractionForm,
  type InteractionForm,
} from "./use-interaction-form";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { FormTextField } from "@/components/forms/form-text-field";
import { SelectField } from "@/components/forms/select-field";
import { RecordPicker } from "@/components/records/record-picker";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { changeField } from "@/lib/forms/change-field";
import { useInteractionMutation } from "@/queries/context/interactions";
import { X } from "lucide-react";

export type ParticipantChoice = { contactEntityId: string; name: string };

export type InteractionChange = {
  entityId: string;
  summary: string;
  action: "edit" | "delete";
  /** A manual interaction can also change its participants, kind and times. */
  origin?: string;
  kind?: InteractionKind;
  occurredAt?: string | Date;
  endedAt?: string | Date | null;
  participants?: ParticipantChoice[];
};

type ChangeProps = {
  change: InteractionChange;
  onClose: () => void;
  onDone?: () => void;
  onRestoreFocus?: () => void;
};

export function NewInteraction(props: { contact?: ParticipantChoice; onClose: () => void }) {
  return <InteractionEditor {...props} />;
}

export function InteractionChangeDialog(props: ChangeProps) {
  return props.change.action === "edit" ? (
    <InteractionEditor {...props} />
  ) : (
    <DeleteInteraction {...props} />
  );
}

function DeleteInteraction({ change, onClose, onDone = onClose, onRestoreFocus }: ChangeProps) {
  const { organizationId } = useWorkspaceScope();
  const mutation = useInteractionMutation(organizationId);
  return (
    <ConfirmDialog
      onRestoreFocus={onRestoreFocus}
      title="Delete interaction?"
      description="Remove this interaction from normal history. This does not delete its contact or linked source."
      confirmLabel="Delete interaction"
      destructive
      pending={mutation.isPending}
      error={mutation.error}
      errorDescription="Couldn’t delete this interaction. Try again."
      onClose={onClose}
      onConfirm={() =>
        mutation.mutate(
          { action: "deleteInteraction", organizationId, entityId: change.entityId },
          { onSuccess: onDone },
        )
      }
    />
  );
}

function InteractionEditor({
  contact,
  change,
  onClose,
  onDone = onClose,
  onRestoreFocus,
}: Omit<ChangeProps, "change"> & { change?: InteractionChange; contact?: ParticipantChoice }) {
  const { organizationId } = useWorkspaceScope();
  const mutation = useInteractionMutation(organizationId);
  const manual =
    !change || (change.origin === "manual" && change.kind !== undefined && !!change.occurredAt);
  const editsParticipants = manual && (!change || !!change.participants);
  const form = useInteractionForm({
    defaultValues: {
      participants: change?.participants ?? (contact ? [contact] : []),
      kind: change?.kind ?? "call",
      occurredAt: localDateTime(change?.occurredAt),
      endedAt: localDateTime(change?.endedAt),
      summary: change?.summary ?? "",
    },
    rules: { participants: editsParticipants, times: manual },
    onSubmit: (values) => {
      if (mutation.isPending) return;
      const input = toInteractionInput(values);
      if (!change) {
        mutation.mutate(
          { action: "createInteraction", organizationId, ...input },
          { onSuccess: onDone },
        );
        return;
      }
      const { participants, summary, ...times } = input;
      mutation.mutate(
        {
          action: "updateInteraction",
          organizationId,
          entityId: change.entityId,
          summary,
          ...(manual && times),
          ...(editsParticipants && { participants }),
        },
        { onSuccess: onDone },
      );
    },
  });
  return (
    <form.Subscribe selector={(state) => state.values.participants.length > 0}>
      {(hasParticipants) => (
        <FormDialog
          title={change ? "Edit interaction" : "New interaction"}
          description={
            change
              ? "The summary remains visible to everyone in the workspace."
              : "Record a past customer touch with one or more contacts. Everyone in the workspace can read this summary."
          }
          saveLabel={change ? "Save" : "Create interaction"}
          disabled={editsParticipants && !hasParticipants}
          pending={mutation.isPending}
          error={mutation.error}
          errorDescription={
            change
              ? "Couldn’t update this interaction. Check the times and try again."
              : "Couldn’t save this interaction. Check the fields and try again."
          }
          onClose={onClose}
          onRestoreFocus={onRestoreFocus}
          onSubmit={() => form.handleSubmit()}
        >
          <InteractionFormFields
            form={form}
            participants={editsParticipants}
            times={manual}
            endedDescription={change ? undefined : "Used for recorded meeting and call duration."}
          />
        </FormDialog>
      )}
    </form.Subscribe>
  );
}

const defaultKinds = interactionKindOptions([
  "call",
  "meeting",
  "email",
  "message",
  "note",
  "other",
]);

/** Participants, kind, times and summary, each shown only when the dialog uses it. */
export function InteractionFormFields({
  form,
  participants = false,
  times = false,
  ended = times,
  endedDescription,
  kinds = defaultKinds,
  summaryLabel = "Summary",
  summaryDescription,
}: {
  form: InteractionForm;
  participants?: boolean;
  times?: boolean;
  ended?: boolean;
  endedDescription?: ReactNode;
  kinds?: ReturnType<typeof interactionKindOptions>;
  summaryLabel?: string;
  summaryDescription?: ReactNode;
}) {
  const id = useId();
  return (
    <>
      {participants && (
        <form.Field name="participants">
          {(field) => (
            <ParticipantsField
              value={field.state.value}
              onChange={(value) => changeField(field, value)}
            />
          )}
        </form.Field>
      )}
      {times && (
        <>
          <form.Field name="kind">
            {(field) => (
              <SelectField
                label="Kind"
                value={field.state.value}
                onChange={(value) => changeField(field, value)}
                onBlur={field.handleBlur}
                errors={field.state.meta.errors}
                options={kinds}
              />
            )}
          </form.Field>
          <form.Field name="occurredAt">
            {(field) => (
              <FormTextField
                field={field}
                id={`${id}-occurred`}
                label="Occurred at"
                type="datetime-local"
                aria-required
              />
            )}
          </form.Field>
          {ended && (
            <form.Field name="endedAt">
              {(field) => (
                <FormTextField
                  field={field}
                  id={`${id}-ended`}
                  label="Ended at (optional)"
                  type="datetime-local"
                  description={endedDescription}
                />
              )}
            </form.Field>
          )}
        </>
      )}
      <form.Field name="summary">
        {(field) => (
          <FormTextField
            field={field}
            id={`${id}-summary`}
            label={summaryLabel}
            multiline
            aria-required
            maxLength={10000}
            description={summaryDescription}
          />
        )}
      </form.Field>
    </>
  );
}

/** The contacts an interaction was with: each chosen contact, and a picker that adds another. */
function ParticipantsField({
  value,
  onChange,
}: {
  value: ParticipantChoice[];
  onChange: (value: ParticipantChoice[]) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      {value.length > 0 && (
        <ul aria-label="Participants" className="flex flex-wrap gap-1.5">
          {value.map((participant) => (
            <li
              key={participant.contactEntityId}
              className="flex items-center gap-1 rounded-md border bg-muted/40 py-0.5 pr-0.5 pl-2 text-sm"
            >
              <span className="truncate">{participant.name}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={`Remove ${participant.name}`}
                onClick={() =>
                  onChange(
                    value.filter((other) => other.contactEntityId !== participant.contactEntityId),
                  )
                }
              >
                <X aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <RecordPicker
        // A new key clears the picker after each choice.
        key={value.length}
        kinds={["contact"]}
        label={value.length ? "Add contact" : "Contact"}
        value=""
        onChange={(contactEntityId, name) => {
          if (!contactEntityId || value.some((other) => other.contactEntityId === contactEntityId))
            return;
          onChange([...value, { contactEntityId, name }]);
        }}
      />
    </div>
  );
}
