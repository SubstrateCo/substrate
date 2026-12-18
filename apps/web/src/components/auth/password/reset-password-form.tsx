import { Link } from "@tanstack/react-router";

import { NativeField, NativeForm } from "../../forms/native-form";
import { AuthFrame } from "../auth-frame";
import { AuthLink } from "../auth-link";
import { formText } from "../form-values";
import { checkPasswordsMatch } from "./check-passwords-match";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { Button } from "@/components/ui/button";
import { useAuthLink } from "@/hooks/navigation/use-auth-href";
import { useResetPassword } from "@/queries/auth/mutations";

export function ResetPasswordForm({
  token,
  error,
  redirect,
}: {
  token: string;
  error: string;
  redirect: string;
}) {
  const reset = useResetPassword(token);
  const authLink = useAuthLink();
  const loginLink = authLink("/login", redirect);
  const requestResetLink = authLink("/forgot-password", redirect);
  const backToSignIn = <AuthLink {...loginLink}>Back to sign in</AuthLink>;

  if (!token || error)
    return (
      <AuthFrame
        title="This reset link doesn’t work"
        description="It may have expired or already been used."
        footer={backToSignIn}
      >
        <div className="grid grid-cols-1">
          <Button asChild size="lg">
            <Link {...requestResetLink}>Request a new link</Link>
          </Button>
        </div>
      </AuthFrame>
    );

  if (reset.isSuccess)
    return (
      <AuthFrame title="Password changed">
        <div className="grid grid-cols-1">
          <Button asChild size="lg">
            <Link {...loginLink}>Sign in</Link>
          </Button>
        </div>
      </AuthFrame>
    );

  return (
    <AuthFrame
      title="Choose a new password"
      footer={
        <>
          Link not working? <AuthLink {...requestResetLink}>Request a new link</AuthLink>
        </>
      }
    >
      <NativeForm
        pending={reset.isPending}
        onSubmit={(form) => reset.mutate(formText(form, "password"))}
      >
        <NativeField
          id="password"
          name="password"
          label="New password"
          description="Use at least 8 characters."
          type="password"
          autoComplete="new-password"
          autoFocus
          minLength={8}
          missingMessage="Choose a new password."
          required
          onInput={(event) => checkPasswordsMatch(event.currentTarget.form, true)}
        />
        <NativeField
          id="confirm"
          name="confirm"
          label="Confirm password"
          type="password"
          autoComplete="new-password"
          minLength={8}
          missingMessage="Enter the new password again."
          required
          onInput={(event) => checkPasswordsMatch(event.currentTarget.form)}
        />
        <FormMessage
          error={reset.error}
          errorDescription="We couldn’t reset your password. Try again, or request a new reset link."
        />
        <div className="grid grid-cols-1">
          <PendingButton size="lg" pending={reset.isPending}>
            Save new password
          </PendingButton>
        </div>
      </NativeForm>
    </AuthFrame>
  );
}
