import { formText } from "@/components/auth/form-values";
import { checkPasswordsMatch } from "@/components/auth/password/check-passwords-match";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { NativeField } from "@/components/forms/native-form";
import { useChangePassword } from "@/queries/auth/password";
import { toast } from "sonner";

export function PasswordChangeDialog({ onClose }: { onClose: () => void }) {
  const change = useChangePassword();
  const close = () => {
    change.reset();
    onClose();
  };
  return (
    <FormDialog
      title="Change password"
      saveLabel="Change password"
      description="Your other devices will be signed out. Agents on another home desktop will stop until you sign in there again. This device will stay signed in."
      nativeValidation
      pending={change.isPending}
      error={change.error}
      errorDescription="We couldn’t change your password. Try again."
      onClose={close}
      onSubmit={(form) =>
        change.mutate(
          {
            currentPassword: formText(form, "currentPassword"),
            newPassword: formText(form, "password"),
          },
          {
            onSuccess: () => {
              toast.success("Password changed. Your other devices have been signed out.");
              close();
            },
          },
        )
      }
    >
      <NativeField
        id="current-password"
        name="currentPassword"
        label="Current password"
        type="password"
        autoComplete="current-password"
        autoFocus
        required
        missingMessage="Enter your current password."
      />
      <NativeField
        id="new-password"
        name="password"
        label="New password"
        description="Use 8 to 128 characters."
        type="password"
        autoComplete="new-password"
        minLength={8}
        maxLength={128}
        required
        missingMessage="Choose a new password."
        onInput={(event) => checkPasswordsMatch(event.currentTarget.form, true)}
      />
      <NativeField
        id="confirm-password"
        name="confirm"
        label="Confirm new password"
        type="password"
        autoComplete="new-password"
        minLength={8}
        maxLength={128}
        required
        missingMessage="Enter the new password again."
        onInput={(event) => checkPasswordsMatch(event.currentTarget.form)}
      />
    </FormDialog>
  );
}
