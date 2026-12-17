import { useQuery } from "@tanstack/react-query";
import { Link, useRouter } from "@tanstack/react-router";

import { useEffect } from "react";

import { EmailField, NativeField, NativeForm } from "../../forms/native-form";
import { AuthFrame } from "../auth-frame";
import { AuthLink } from "../auth-link";
import { formText } from "../form-values";
import { SignOutButton } from "@/components/auth/sign-out/sign-out-button";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { Button } from "@/components/ui/button";
import {
  useAuthHref,
  useAuthLink,
  useElectronAuthorization,
} from "@/hooks/navigation/use-auth-href";
import { safeRedirect } from "@/lib/auth/navigation";
import { ensureElectronRedirect, useElectronTransfer } from "@/queries/auth/desktop-mutations";
import { useEmailLogin } from "@/queries/auth/mutations";
import { sessionQueryOptions } from "@/queries/auth/session";

export function BrowserLoginForm({ redirect, email }: { redirect: string; email: string }) {
  const query = useElectronAuthorization();
  const authHref = useAuthHref();
  const authLink = useAuthLink();
  const router = useRouter();
  const session = useQuery({ ...sessionQueryOptions(), enabled: !!query });
  const login = useEmailLogin();
  if (query && (login.isSuccess || session.data?.user.emailVerified))
    return (
      <BrowserElectronReturn
        redirect={redirect}
        email={session.data?.user.email ?? login.variables?.email}
      />
    );
  const invitation = safeRedirect(redirect).startsWith("/accept-invitation/");
  const signupLink = authLink("/signup", redirect);
  return (
    <AuthFrame
      title={invitation ? "Accept your invitation" : "Sign in"}
      description={
        invitation
          ? "New to Substrate? Create an account first, then verify your email to accept your invitation."
          : undefined
      }
      footer={
        invitation ? undefined : (
          <>
            New to Substrate? <AuthLink {...signupLink}>Create account</AuthLink>
          </>
        )
      }
    >
      {invitation && (
        <div className="space-y-6">
          <div className="grid grid-cols-1">
            <Button asChild size="lg">
              <Link {...signupLink}>Create account to accept invitation</Link>
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">Already have an account? Sign in below.</p>
        </div>
      )}
      <NativeForm
        pending={login.isPending}
        onSubmit={(form) =>
          login.mutate(
            {
              email: formText(form, "email"),
              password: formText(form, "password"),
              callbackURL: query ? authHref("/login", redirect) : safeRedirect(redirect),
              query,
            },
            {
              onSuccess: (result, input) => {
                if (result.verificationRequired) {
                  return router.navigate(authLink("/verify-email", redirect, input.email));
                }
                if (!query) return router.navigate({ href: safeRedirect(redirect) });
              },
            },
          )
        }
      >
        <EmailField defaultValue={email} autoFocus={!email} />
        <NativeField
          id="password"
          name="password"
          label="Password"
          type="password"
          autoComplete="current-password"
          autoFocus={!!email}
          labelAction={
            <AuthLink
              {...authLink("/forgot-password", redirect)}
              className="text-xs font-normal text-muted-foreground hover:text-foreground"
            >
              Forgot password?
            </AuthLink>
          }
          required
          missingMessage="Enter your password."
        />
        <FormMessage
          error={login.error}
          errorDescription="We couldn’t sign you in. Check your details and try again."
        />
        <div className="grid grid-cols-1">
          <PendingButton
            size="lg"
            variant={invitation ? "outline" : "default"}
            pending={login.isPending}
          >
            Sign in
          </PendingButton>
        </div>
      </NativeForm>
    </AuthFrame>
  );
}

function BrowserElectronReturn({ redirect, email }: { redirect: string; email?: string }) {
  const transfer = useElectronTransfer();
  const query = useElectronAuthorization();
  const transferred = transfer.isSuccess ? transfer.submittedAt : 0;
  // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Each successful transfer restarts the wait for the desktop app.
  useEffect(() => ensureElectronRedirect(), [transferred]);
  return (
    <AuthFrame title="Return to Substrate" actions={<SignOutButton destination={redirect} />}>
      {email && (
        <p className="rounded-md bg-muted px-3 py-2 text-sm wrap-anywhere text-muted-foreground">
          Signed in as {email}
        </p>
      )}
      <FormMessage
        error={transfer.error}
        errorDescription="Could not return to Substrate. Please try again."
      />
      <div className="grid grid-cols-1">
        <PendingButton
          size="lg"
          pending={transfer.isPending}
          onClick={() => transfer.mutate(query)}
        >
          Continue to Substrate
        </PendingButton>
      </div>
    </AuthFrame>
  );
}
