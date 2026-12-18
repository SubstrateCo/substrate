import { checkPasswordsMatch } from "./check-passwords-match";
import { NativeField } from "@/components/forms/native-form";

export function PasswordConfirmFields({
  passwordId = "password",
  confirmId = "confirm",
  confirmLabel = "Confirm password",
  description = "Use at least 8 characters.",
  maxLength,
  autoFocus = false,
}: {
  passwordId?: string;
  confirmId?: string;
  confirmLabel?: string;
  description?: string;
  maxLength?: number;
  autoFocus?: boolean;
}) {
  return (
    <>
      <NativeField
        id={passwordId}
        name="password"
        label="New password"
        description={description}
        type="password"
        autoComplete="new-password"
        autoFocus={autoFocus}
        minLength={8}
        maxLength={maxLength}
        missingMessage="Choose a new password."
        required
        onInput={(event) => checkPasswordsMatch(event.currentTarget.form, true)}
      />
      <NativeField
        id={confirmId}
        name="confirm"
        label={confirmLabel}
        type="password"
        autoComplete="new-password"
        minLength={8}
        maxLength={maxLength}
        missingMessage="Enter the new password again."
        required
        onInput={(event) => checkPasswordsMatch(event.currentTarget.form)}
      />
    </>
  );
}
