import { useRouter } from "@tanstack/react-router";

import { EmailField, NativeField, NativeForm } from "../../forms/native-form";
import { AuthFrame } from "../auth-frame";
import { AuthLink } from "../auth-link";
import { formText } from "../form-values";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import {
  useAuthHref,
  useAuthLink,
  useElectronAuthorization,
} from "@/hooks/navigation/use-auth-href";
import { safeRedirect } from "@/lib/auth/navigation";
import { useEmailSignup } from "@/queries/auth/mutations";

export function BrowserSignupForm({ redirect }: { redirect: string }) {
  const signup = useEmailSignup();
  const query = useElectronAuthorization();
  const authHref = useAuthHref();
  const authLink = useAuthLink();
  const router = useRouter();
  const invitation = safeRedirect(redirect).startsWith("/accept-invitation/");
  return (
    <AuthFrame
      title={invitation ? "Create an account to join your team" : "Create your account"}
      description={
        invitation
          ? "Use the email address that received the invitation. After you verify your email and sign in, you can accept it."
          : undefined
      }
      footer={
        <>
          Already have an account? <AuthLink {...authLink("/login", redirect)}>Sign in</AuthLink>
        </>
      }
    >
      <NativeForm
        pending={signup.isPending}
        onSubmit={(form) => {
          const email = formText(form, "email");
          signup.mutate(
            {
              name: formText(form, "name"),
              email,
              password: formText(form, "password"),
              callbackURL: authHref("/login", redirect, email),
              query,
            },
            { onSuccess: () => router.navigate(authLink("/verify-email", redirect, email)) },
          );
        }}
      >
        <NativeField
          id="name"
          name="name"
          label="Name"
          autoComplete="name"
          autoFocus
          missingMessage="Enter your name."
          required
        />
        <EmailField />
        <NativeField
          id="password"
          name="password"
          label="Password"
          description="Use at least 8 characters."
          type="password"
          autoComplete="new-password"
          minLength={8}
          missingMessage="Choose a password."
          required
        />
        <FormMessage
          error={signup.error}
          errorDescription="We couldn’t create your account. Please try again."
        />
        <div className="grid grid-cols-1">
          <PendingButton size="lg" pending={signup.isPending}>
            Create account
          </PendingButton>
        </div>
      </NativeForm>
    </AuthFrame>
  );
}
