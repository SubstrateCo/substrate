import { localDateTime, toInteractionInput } from "@substrate/contracts/context/interaction-forms";
import type { InteractionKind } from "@substrate/contracts/context/interactions";

import { InteractionFormFields } from "./interaction-form";
import type { ParticipantChoice } from "./participants-field";
import { useInteractionForm } from "./use-interaction-form";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useInteractionMutation } from "@/queries/context/interactions";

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

export function InteractionChangeDialog({
  change,
  onClose,
  onDone = onClose,
  onRestoreFocus,
}: {
  change: InteractionChange;
  onClose: () => void;
  onDone?: () => void;
  onRestoreFocus?: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const mutation = useInteractionMutation(organizationId);
  if (change.action === "edit")
    return (
      <InteractionEditDialog
        change={change}
        onClose={onClose}
        onDone={onDone}
        onRestoreFocus={onRestoreFocus}
      />
    );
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

function InteractionEditDialog({
  change,
  onClose,
  onDone,
  onRestoreFocus,
}: {
  change: InteractionChange;
  onClose: () => void;
  onDone: () => void;
  onRestoreFocus?: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const mutation = useInteractionMutation(organizationId);
  const manual = change.origin === "manual" && change.kind !== undefined && !!change.occurredAt;
  const editsParticipants = manual && !!change.participants;
  const form = useInteractionForm({
    defaultValues: {
      participants: change.participants ?? [],
      kind: change.kind ?? "call",
      occurredAt: localDateTime(change.occurredAt),
      endedAt: localDateTime(change.endedAt),
      summary: change.summary,
    },
    rules: { participants: editsParticipants, times: manual },
    onSubmit: (values) => {
      if (mutation.isPending) return;
      const { participants, summary, ...times } = toInteractionInput(values);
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
          title="Edit interaction"
          description="The summary remains visible to everyone in the workspace."
          saveLabel="Save"
          disabled={editsParticipants && !hasParticipants}
          pending={mutation.isPending}
          error={mutation.error}
          errorDescription="Couldn’t update this interaction. Check the times and try again."
          onClose={onClose}
          onRestoreFocus={onRestoreFocus}
          onSubmit={() => form.handleSubmit()}
        >
          <InteractionFormFields form={form} participants={editsParticipants} times={manual} />
        </FormDialog>
      )}
    </form.Subscribe>
  );
}
