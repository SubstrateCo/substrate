import { EmailField, NativeForm } from "../../forms/native-form";
import { AuthFrame } from "../auth-frame";
import { AuthLink } from "../auth-link";
import { formText } from "../form-values";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { Button } from "@/components/ui/button";
import { useAuthHref, useAuthLink } from "@/hooks/navigation/use-auth-href";
import { useSendVerificationEmail } from "@/queries/auth/mutations";

const verifyCopy = {
  title: "Verify your email",
  description: "Open the link we emailed you to finish setting up your account.",
  action: "Resend verification email",
};

const invalidLinkCopy = {
  title: "This verification link doesn’t work",
  description:
    "It may have expired or already been used. Send a new one and open it from your inbox.",
  action: "Send a new link",
};

export function VerifyEmailScreen({
  redirect,
  email,
  error,
}: {
  redirect: string;
  email: string;
  error: string;
}) {
  const authHref = useAuthHref();
  const authLink = useAuthLink();
  const resend = useSendVerificationEmail((email) => authHref("/login", redirect, email));
  const sentTo = resend.isSuccess ? resend.variables : undefined;
  const footer = <AuthLink {...authLink("/login", redirect, email)}>Back to sign in</AuthLink>;
  if (sentTo)
    return (
      <AuthFrame
        title="Check your inbox"
        description={
          <>
            We sent a new verification link to{" "}
            <span className="font-medium wrap-anywhere text-foreground">{sentTo}</span>. Open it,
            then sign in. Check your spam folder if it doesn’t arrive.
          </>
        }
        footer={footer}
      >
        <div className="grid grid-cols-1">
          <Button type="button" variant="outline" size="lg" onClick={() => resend.reset()}>
            Use a different email
          </Button>
        </div>
      </AuthFrame>
    );
  const copy = error ? invalidLinkCopy : verifyCopy;
  return (
    <AuthFrame title={copy.title} description={copy.description} footer={footer}>
      <NativeForm
        pending={resend.isPending}
        onSubmit={(form) => resend.mutate(formText(form, "email"))}
      >
        <EmailField defaultValue={email} />
        <FormMessage
          error={resend.error}
          errorDescription="We couldn’t send a verification email. Please try again."
        />
        <div className="grid grid-cols-1">
          <PendingButton size="lg" pending={resend.isPending}>
            {copy.action}
          </PendingButton>
        </div>
      </NativeForm>
    </AuthFrame>
  );
}
