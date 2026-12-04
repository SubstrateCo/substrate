import { PendingButton } from "../../feedback/actions/pending-button";
import { EmailField, NativeForm } from "../../forms/native-form";
import { AuthFrame } from "../auth-frame";
import { AuthLink } from "../auth-link";
import { formText } from "../form-values";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { Button } from "@/components/ui/button";
import { useAuthHref, useAuthLink } from "@/hooks/use-auth-href";
import { useRequestPasswordReset } from "@/queries/auth/mutations";

export function ForgotPasswordForm({ redirect }: { redirect: string }) {
  const authHref = useAuthHref();
  const authLink = useAuthLink();
  const reset = useRequestPasswordReset(authHref("/reset-password", redirect));
  const footer = <AuthLink {...authLink("/login", redirect)}>Back to sign in</AuthLink>;
  if (reset.isSuccess)
    return (
      <AuthFrame
        title="Check your inbox"
        description="If an account exists for that email, we sent a link to choose a new password."
        footer={footer}
      >
        <Button
          type="button"
          variant="outline"
          size="lg"
          className="w-full"
          onClick={() => reset.reset()}
        >
          Use a different email
        </Button>
      </AuthFrame>
    );
  return (
    <AuthFrame
      title="Reset your password"
      description="Enter your account email. We’ll send you a link to choose a new password."
      footer={footer}
    >
      <NativeForm
        pending={reset.isPending}
        onSubmit={(form) => reset.mutate(formText(form, "email"))}
      >
        <EmailField autoFocus />
        <FormMessage
          error={reset.error}
          errorDescription="We couldn’t send a reset link. Please try again."
        />
        <PendingButton className="w-full" size="lg" pending={reset.isPending}>
          Send reset link
        </PendingButton>
      </NativeForm>
    </AuthFrame>
  );
}
