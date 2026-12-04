import type { InteractionFormValues } from "@substrate/contracts/context/interaction-forms";

import { InteractionFormFields } from "./interaction-form";
import type { ParticipantChoice } from "./participants-field";
import { useInteractionForm } from "./use-interaction-form";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";

export function InteractionEditor({
  pending,
  error,
  onClose,
  onSubmit,
  participants,
}: {
  pending: boolean;
  error: Error | null;
  onClose: () => void;
  onSubmit: (values: InteractionFormValues) => void;
  /** The contacts the interaction starts with. */
  participants: ParticipantChoice[];
}) {
  const form = useInteractionForm({
    defaultValues: { participants },
    onSubmit: (values) => {
      if (!pending) onSubmit(values);
    },
  });
  return (
    <form.Subscribe selector={(state) => state.values.participants.length > 0}>
      {(canSubmit) => (
        <FormDialog
          title="New interaction"
          description="Record a past customer touch with one or more contacts. Everyone in the workspace can read this summary."
          saveLabel="Create interaction"
          disabled={!canSubmit}
          pending={pending}
          error={error}
          errorDescription="Couldn’t save this interaction. Check the fields and try again."
          onClose={onClose}
          onSubmit={() => form.handleSubmit()}
        >
          <InteractionFormFields
            form={form}
            participants
            times
            endedDescription="Used for recorded meeting and call duration."
          />
        </FormDialog>
      )}
    </form.Subscribe>
  );
}
