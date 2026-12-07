import type { tableFormSchema } from "@substrate/contracts/tables/forms";

import { useState } from "react";

import { TextField } from "@/features/records/ui/fields";
import { FormSheet } from "@/features/records/ui/sheet";

/** A form sheet that asks for one name, as when creating a table or saving a view. */
export function NameForm({
  title,
  description,
  saveLabel,
  label,
  maxLength,
  schema,
  name = "",
  requireName = false,
  pending,
  error,
  onSave,
  onClose,
}: {
  title: string;
  description: string;
  saveLabel: string;
  label: string;
  maxLength: number;
  schema: typeof tableFormSchema;
  /** The current name, or empty for a new one. */
  name?: string;
  /** Disables saving while the name is blank. */
  requireName?: boolean;
  pending: boolean;
  error: Error | null;
  onSave: (name: string) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(name);
  const [submitted, setSubmitted] = useState(false);
  const parsed = schema.safeParse({ name: draft });
  const issue = parsed.success ? null : (parsed.error.issues[0]?.message ?? null);
  const save = () => {
    setSubmitted(true);
    if (parsed.success) onSave(parsed.data.name);
  };
  return (
    <FormSheet
      title={title}
      description={description}
      saveLabel={saveLabel}
      dirty={draft !== name}
      pending={pending}
      canSave={!requireName || !!draft.trim()}
      error={error}
      onSave={save}
      onClose={onClose}
    >
      <TextField
        label={label}
        value={draft}
        onChange={setDraft}
        maxLength={maxLength}
        autoFocus
        returnKeyType="done"
        onSubmitEditing={save}
        error={submitted ? issue : null}
      />
    </FormSheet>
  );
}
