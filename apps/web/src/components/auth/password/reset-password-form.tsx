import { Link } from "@tanstack/react-router";

import { PendingButton } from "../../feedback/actions/pending-button";
import { NativeField, NativeForm } from "../../forms/native-form";
import { AuthFrame } from "../auth-frame";
import { AuthLink } from "../auth-link";
import { formText } from "../form-values";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { Button } from "@/components/ui/button";
import { useAuthLink } from "@/hooks/use-auth-href";
import { useResetPassword } from "@/queries/auth/mutations";

function checkPasswordsMatch(form: HTMLFormElement | null, revalidate = false) {
  const password = form?.elements.namedItem("password");
  const confirm = form?.elements.namedItem("confirm");
  if (!(password instanceof HTMLInputElement) || !(confirm instanceof HTMLInputElement)) return;
  confirm.setCustomValidity(
    confirm.value && confirm.value !== password.value ? "The passwords don’t match." : "",
  );
  if (revalidate) confirm.dispatchEvent(new Event("input", { bubbles: true }));
}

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
        description="It may have expired or already been used. Request a new one to choose a password."
        footer={backToSignIn}
      >
        <Button asChild size="lg" className="w-full">
          <Link {...requestResetLink}>Request a new link</Link>
        </Button>
      </AuthFrame>
    );

  if (reset.isSuccess)
    return (
      <AuthFrame
        title="Password changed"
        description="Your password was changed. You can now sign in."
      >
        <Button asChild size="lg" className="w-full">
          <Link {...loginLink}>Sign in</Link>
        </Button>
      </AuthFrame>
    );

  return (
    <AuthFrame
      title="Choose a new password"
      description="Enter a new password for your account."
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
        <PendingButton className="w-full" size="lg" pending={reset.isPending}>
          Save new password
        </PendingButton>
      </NativeForm>
    </AuthFrame>
  );
}
