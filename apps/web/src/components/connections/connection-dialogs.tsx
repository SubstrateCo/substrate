import { connectionInviteInput } from "@substrate/contracts/connections";

import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { NativeField } from "@/components/forms/native-form";
import type { ConnectionRemovalAction } from "@/queries/connections/mutations";

export type ConnectionConfirmation = ConnectionRemovalAction & { name: string };

type DialogState = {
  pending: boolean;
  error: Error | null;
  onClose: () => void;
  onRestoreFocus: () => void;
};

export function ConnectOrganizationDialog({
  onInvite,
  ...state
}: DialogState & { onInvite: (email: string) => void }) {
  return (
    <FormDialog
      title="Connect organization"
      description="Email a partner to connect your workspaces. After an owner or admin accepts, either organization can share channels with the other."
      saveLabel="Send connection invitation"
      nativeValidation
      {...state}
      onSubmit={(form) => onInvite(connectionInviteInput.shape.email.parse(form.get("email")))}
    >
      <NativeField
        id="connection-email"
        name="email"
        label="Partner email"
        type="email"
        maxLength={320}
        required
        missingMessage="Enter your partner’s email address."
        autoFocus
      />
    </FormDialog>
  );
}

export function ConnectionConfirmDialog({
  confirmation,
  onConfirm,
  ...state
}: DialogState & { confirmation: ConnectionConfirmation; onConfirm: () => void }) {
  const disconnect = confirmation.kind === "disconnect";
  return (
    <ConfirmDialog
      title={
        disconnect
          ? `Disconnect ${confirmation.name}?`
          : `Revoke the invitation to ${confirmation.name}?`
      }
      description={
        disconnect
          ? "Partner access to shared channels stops for both organizations. Earlier messages stay. Reconnecting does not restore channel access."
          : "This connection invitation will stop working."
      }
      confirmLabel={disconnect ? "Disconnect organization" : "Revoke invitation"}
      destructive
      {...state}
      onConfirm={onConfirm}
    />
  );
}
