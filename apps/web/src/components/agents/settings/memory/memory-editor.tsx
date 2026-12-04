import type { MemoryEntry } from "@substrate/contracts/agent-work";

import { revalidateLogic, useForm } from "@tanstack/react-form";

import { useId } from "react";

import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { FormTextField } from "@/components/forms/form-text-field";
import { memoryEditError, memoryTextLimit } from "@/lib/agent-work/memory";

export function MemoryEditor({
  entry,
  entries,
  pending,
  error,
  onSave,
  onClose,
  onRestoreFocus,
}: {
  entry: MemoryEntry;
  entries: readonly MemoryEntry[];
  pending: boolean;
  error: Error | null;
  onSave: (text: string) => void;
  onClose: () => void;
  onRestoreFocus: () => void;
}) {
  const id = useId();
  const form = useForm({
    defaultValues: { text: entry.text },
    validationLogic: revalidateLogic({ mode: "submit", modeAfterSubmission: "change" }),
    validators: {
      onDynamic: ({ value }) => {
        const message = memoryEditError(entry, value.text, entries);
        return message ? { fields: { text: { message } } } : undefined;
      },
    },
    onSubmit: ({ value }) => onSave(value.text.trim()),
  });
  return (
    <FormDialog
      title="Edit memory"
      description="This changes what the agent remembers. Its scope and expiry stay the same."
      saveLabel="Save"
      pending={pending}
      error={error}
      errorDescription="We couldn't save this memory. Try again."
      onClose={onClose}
      onRestoreFocus={onRestoreFocus}
      onSubmit={() => void form.handleSubmit()}
    >
      <form.Field name="text">
        {(field) => (
          <FormTextField
            field={field}
            id={id}
            label="Memory"
            multiline
            rows={6}
            maxLength={memoryTextLimit(entry.scope)}
          />
        )}
      </form.Field>
    </FormDialog>
  );
}
