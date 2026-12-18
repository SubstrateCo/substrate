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
import {
  connectionSignIn,
  oauthNotices,
  oauthSignInStep,
  type ConnectionRequest,
} from "@/lib/auth/oauth-query";
import { ensureElectronRedirect, useElectronTransfer } from "@/queries/auth/desktop-mutations";
import { useEmailLogin } from "@/queries/auth/mutations";
import { sessionQueryOptions } from "@/queries/auth/session";
import { toast } from "sonner";

/** One short line above the form: an invitation, or an assistant's connection that continues. */
function signInDescription({ invitation, line }: { invitation: boolean; line?: string }) {
  if (invitation)
    return "New to Substrate? Create an account first, then verify your email to accept your invitation.";
  // The app's name is not verified before sign-in, so the line does not name it.
  return line;
}

export function BrowserLoginForm({
  redirect,
  email,
  connection,
}: {
  redirect: string;
  email: string;
  /** The provider's signed request and its check, when an assistant's app sent the browser here. */
  connection?: ConnectionRequest;
}) {
  const connecting = connectionSignIn(connection);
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
  const oauthStep = login.data && oauthSignInStep(login.data, login.variables.oauthQuery);
  // A refused request says so before anyone signs in; a stop after sign-in says why.
  const oauthNotice =
    oauthStep?.next === "stop" ? oauthNotices[oauthStep.notice] : (connecting.notice ?? null);
  const invitation = safeRedirect(redirect).startsWith("/accept-invitation/");
  const signupLink = authLink("/signup", redirect);
  return (
    <AuthFrame
      title={invitation ? "Accept your invitation" : "Sign in"}
      description={signInDescription({ invitation, line: connecting.line })}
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
        pending={login.isPending || connecting.checking}
        onSubmit={(form) =>
          login.mutate(
            {
              email: formText(form, "email"),
              password: formText(form, "password"),
              callbackURL: query ? authHref("/login", redirect) : safeRedirect(redirect),
              query,
              oauthQuery: connecting.send,
            },
            {
              onSuccess: (result, input) => {
                // An assistant's app sent the browser here: its authorization goes on to consent,
                // or the form says what to do (`oauthNotice`). A request refused after sign-in
                // leaves the owner signed in, in the app, told to connect again.
                const step = oauthSignInStep(result, input.oauthQuery);
                if (step?.next === "stop") return;
                if (step?.next === "continue") return window.location.assign(step.url);
                if (step?.next === "app") toast.warning(oauthNotices[step.notice]);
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
          error={login.error ?? oauthNotice}
          errorDescription="We couldn’t sign you in. Check your details and try again."
        />
        <div className="grid grid-cols-1">
          <PendingButton
            size="lg"
            variant={invitation ? "outline" : "default"}
            pending={login.isPending || connecting.checking}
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
