import { actionErrorMessage } from "@substrate/contracts/results/action-message";

import { useState } from "react";

import { SettingsFooter } from "./settings-footer";
import { SettingsBlock } from "./settings-page";
import { AuthField } from "@/components/auth/auth-field";

/**
 * A name to edit, as the web `NameSettingsCard`: the field follows the saved name until the
 * person types, then Discard and Save appear under it.
 */
export function NameSetting({
  title,
  description,
  label,
  missingMessage,
  value,
  maxLength = 100,
  pending,
  error,
  errorDescription,
  onSave,
}: {
  title: string;
  description: string;
  label: string;
  missingMessage: string;
  value: string;
  maxLength?: number;
  pending: boolean;
  error?: Error | null;
  errorDescription: string;
  onSave: (name: string, onSaved: () => void) => void;
}) {
  const [draft, setDraft] = useState<string>();
  const [invalid, setInvalid] = useState<string>();
  const current = draft ?? value;
  // The session can show the new name before the save ends, so a save in flight is not saved yet.
  const dirty = pending || current.trim() !== value;
  const save = () => {
    const name = current.trim();
    if (!name) {
      setInvalid(missingMessage);
      return;
    }
    setInvalid(undefined);
    if (name === value || pending) return;
    onSave(name, () => setDraft(undefined));
  };
  return (
    <SettingsBlock title={title} description={description}>
      <AuthField
        label={label}
        value={current}
        maxLength={maxLength}
        error={invalid}
        autoCorrect={false}
        editable={!pending}
        returnKeyType="done"
        onSubmitEditing={save}
        onChangeText={(next) => {
          setDraft(next);
          if (invalid && next.trim()) setInvalid(undefined);
        }}
      />
      {dirty || error ? (
        <SettingsFooter
          dirty={dirty}
          pending={pending}
          error={error ? actionErrorMessage(error, errorDescription) : undefined}
          onSave={save}
          onDiscard={() => {
            setDraft(undefined);
            setInvalid(undefined);
          }}
        />
      ) : null}
    </SettingsBlock>
  );
}
