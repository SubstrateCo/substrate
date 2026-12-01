import type { MemoryEntry } from "@substrate/contracts/agent-work";

import { useId, useState } from "react";

import { FormDialog } from "@/components/feedback/form-dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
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
  const [text, setText] = useState(entry.text);
  const [submitted, setSubmitted] = useState(false);
  const invalid = submitted ? memoryEditError(entry, text, entries) : undefined;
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
      onSubmit={() => {
        setSubmitted(true);
        if (!memoryEditError(entry, text, entries)) onSave(text.trim());
      }}
    >
      <Field data-invalid={!!invalid}>
        <FieldLabel htmlFor={id}>Memory</FieldLabel>
        <Textarea
          id={id}
          rows={6}
          maxLength={memoryTextLimit(entry.scope)}
          value={text}
          aria-invalid={!!invalid}
          aria-describedby={invalid ? `${id}-error` : undefined}
          onChange={(event) => setText(event.target.value)}
        />
        {invalid && <FieldError id={`${id}-error`}>{invalid}</FieldError>}
      </Field>
    </FormDialog>
  );
}
