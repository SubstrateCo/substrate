import type { InteractionKind } from "@substrate/contracts/context/interactions";

import { useState } from "react";

import { interactionTypes } from "./interaction-types";
import { formText } from "@/components/crm/form-text";
import { ConfirmDialog } from "@/components/feedback/confirm-dialog";
import { FormDialog } from "@/components/feedback/form-dialog";
import { NativeField } from "@/components/forms/native-form";
import { SelectField } from "@/components/forms/select-field";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useInteractionMutation } from "@/queries/context/interactions";

export type InteractionChange = {
  entityId: string;
  summary: string;
  action: "edit" | "delete";
  /** A manual interaction can also change its kind and times. */
  origin?: string;
  kind?: InteractionKind;
  occurredAt?: string | Date;
  endedAt?: string | Date | null;
};

/** The value of a datetime-local field, in the viewer's time zone. */
function localTime(value: string | Date | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

const kinds = (["call", "meeting", "email", "message", "note", "other"] as const).map((value) => ({
  value,
  label: interactionTypes[value].label,
}));

export function InteractionChangeDialog({
  change,
  onClose,
  onDone = onClose,
}: {
  change: InteractionChange;
  onClose: () => void;
  onDone?: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const mutation = useInteractionMutation(organizationId);
  const manual = change.origin === "manual" && change.kind !== undefined && !!change.occurredAt;
  const [kind, setKind] = useState<InteractionKind>(change.kind ?? "call");
  if (change.action === "edit")
    return (
      <FormDialog
        title="Edit interaction"
        description="The summary remains visible to everyone in the workspace."
        saveLabel="Save"
        nativeValidation
        pending={mutation.isPending}
        error={mutation.error}
        errorDescription="Couldn’t update this interaction. Check the times and try again."
        onClose={onClose}
        onSubmit={(form) =>
          mutation.mutate(
            {
              action: "updateInteraction",
              organizationId,
              entityId: change.entityId,
              summary: formText(form, "summary"),
              ...(manual && {
                kind,
                occurredAt: new Date(formText(form, "occurredAt")).toISOString(),
                endedAt: formText(form, "endedAt")
                  ? new Date(formText(form, "endedAt")).toISOString()
                  : null,
              }),
            },
            { onSuccess: onDone },
          )
        }
      >
        {manual && (
          <>
            <SelectField label="Kind" value={kind} onChange={setKind} options={kinds} />
            <NativeField
              id="edit-interaction-occurred"
              name="occurredAt"
              label="Occurred at"
              type="datetime-local"
              defaultValue={localTime(change.occurredAt)}
              required
              missingMessage="Choose when it happened."
            />
            <NativeField
              id="edit-interaction-ended"
              name="endedAt"
              label="Ended at (optional)"
              type="datetime-local"
              defaultValue={localTime(change.endedAt)}
            />
          </>
        )}
        <NativeField
          id="edit-interaction-summary"
          name="summary"
          label="Summary"
          multiline
          defaultValue={change.summary}
          required
          missingMessage="Enter a summary."
          maxLength={10000}
        />
      </FormDialog>
    );
  return (
    <ConfirmDialog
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
