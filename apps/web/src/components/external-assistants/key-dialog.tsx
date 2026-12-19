import type { IssuedExternalKey } from "@substrate/contracts/external-assistants";

import { useState } from "react";

import { KeyReveal } from "./key-reveal";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";

/**
 * Issues a key and shows it once. The key lives only in this dialog's state, so it is gone when
 * the dialog closes. Replacing a key asks first, because the old key stops working at once.
 */
export function ExternalKeyDialog({
  assistantId,
  name,
  replace,
  onIssue,
  onClose,
  onRestoreFocus,
}: {
  assistantId: string;
  name: string;
  replace: boolean;
  onIssue: (assistantId: string) => Promise<IssuedExternalKey>;
  onClose: () => void;
  onRestoreFocus?: () => void;
}) {
  const [key, setKey] = useState<string>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const close = () => {
    setKey(undefined);
    onClose();
  };
  const issue = async () => {
    setPending(true);
    setError(null);
    try {
      setKey((await onIssue(assistantId)).key);
    } catch (failure) {
      setError(failure instanceof Error ? failure : new Error("Key not created."));
    } finally {
      setPending(false);
    }
  };
  if (key)
    return (
      <ConfirmDialog
        title={`Key for ${name}`}
        description="Paste this key into the assistant's connector form. Never paste it into a chat. You cannot see it again."
        onClose={close}
        onRestoreFocus={onRestoreFocus}
      >
        <KeyReveal value={key} />
      </ConfirmDialog>
    );
  return (
    <ConfirmDialog
      title={replace ? `Replace the key for ${name}?` : `Create a key for ${name}?`}
      description={
        replace
          ? "The old key stops working at once."
          : "You see the key only once. Have the assistant's connector form ready."
      }
      confirmLabel={replace ? "Replace key" : "Create key"}
      destructive={replace}
      pending={pending}
      error={error}
      errorDescription="We couldn’t create a key. Try again."
      onClose={close}
      onRestoreFocus={onRestoreFocus}
      onConfirm={() => void issue()}
    />
  );
}
