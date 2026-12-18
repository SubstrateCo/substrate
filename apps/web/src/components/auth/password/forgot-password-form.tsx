import { EmailField, NativeForm } from "../../forms/native-form";
import { AuthFrame } from "../auth-frame";
import { AuthLink } from "../auth-link";
import { formText } from "../form-values";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { Button } from "@/components/ui/button";
import { useAuthHref, useAuthLink } from "@/hooks/navigation/use-auth-href";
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
        <div className="grid grid-cols-1">
          <Button type="button" variant="outline" size="lg" onClick={() => reset.reset()}>
            Use a different email
          </Button>
        </div>
      </AuthFrame>
    );
  return (
    <AuthFrame title="Reset your password" footer={footer}>
      <NativeForm
        pending={reset.isPending}
        onSubmit={(form) => reset.mutate(formText(form, "email"))}
      >
        <EmailField autoFocus />
        <FormMessage
          error={reset.error}
          errorDescription="We couldn’t send a reset link. Please try again."
        />
        <div className="grid grid-cols-1">
          <PendingButton size="lg" pending={reset.isPending}>
            Send reset link
          </PendingButton>
        </div>
      </NativeForm>
    </AuthFrame>
  );
}
