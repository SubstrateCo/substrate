import { ApiError } from "@substrate/contracts/http-result";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";

import { useEffect } from "react";

import { ConsentProblem, ConsentScreen } from "./consent-screen";
import {
  decideConsent,
  readConsentContext,
  readRequestStatus,
} from "@/api/external-assistants/oauth-requests";
import { Spinner } from "@/components/ui/spinner";
import {
  consentPageStep,
  invalidRequestNotice,
  signedRequest,
  usedRequestNotice,
  verifyThenConnect,
} from "@/lib/auth/oauth-query";
import { sessionQueryOptions } from "@/queries/auth/session";
import { queryKeys } from "@/queries/keys";

/** The consent routes answer an invalid or expired signed request with `INVALID_INPUT`. */
const refusedRequest = (error: Error | null) =>
  error instanceof ApiError && error.code === "INVALID_INPUT";
/** And one that an Allow or Cancel already decided with `CONFLICT`. */
const usedRequest = (error: Error | null) => error instanceof ApiError && error.code === "CONFLICT";

function useConsentRequest(oauth: string | undefined) {
  // The signed request travels as the one opaque `oauth` parameter; it is decoded, never rebuilt.
  const oauthQuery = signedRequest(oauth) ?? "";
  // The request's own check runs first and needs no session: it tells only about this string.
  const status = useQuery({
    queryKey: queryKeys.externalAssistantRequest(oauthQuery),
    queryFn: ({ signal }) => readRequestStatus(oauthQuery, signal),
    enabled: !!oauthQuery,
    retry: false,
    staleTime: Infinity,
  });
  const session = useQuery(sessionQueryOptions());
  const user = session.data?.user;
  const signedIn = user ? "signed-in" : "signed-out";
  const verified = !!user?.emailVerified;
  const step = consentPageStep({
    // A failed check counts as a dead link: the app must ask again either way.
    status: status.isPending ? "checking" : (status.data?.status ?? "invalid"),
    session: session.isPending ? "pending" : signedIn,
  });
  const context = useQuery({
    queryKey: queryKeys.externalAssistantConsent(oauthQuery),
    queryFn: ({ signal }) => readConsentContext(oauthQuery, signal),
    enabled: step === "consent" && verified,
    retry: false,
    staleTime: Infinity,
  });
  const decide = useMutation({
    mutationFn: decideConsent,
    // The browser leaves for the app, so the page keeps its pending state until it is gone.
    onSuccess: ({ redirectUrl }) => window.location.assign(redirectUrl),
  });
  const { reset } = decide;
  const { refetch } = status;
  // Back after Allow can restore this page from the browser's cache, still pending: check the
  // request again, which now reads as used.
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      reset();
      void refetch();
    };
    window.addEventListener("pageshow", restored);
    return () => window.removeEventListener("pageshow", restored);
  }, [reset, refetch]);
  return { oauthQuery, step, verified, context, decide };
}

/** The server checks the signed request and the owner. Either decision leaves for the app. */
export function ConsentPage({ oauth }: { oauth: string | undefined }) {
  const router = useRouter();
  const { oauthQuery, step, verified, context, decide } = useConsentRequest(oauth);
  if (!oauthQuery)
    return (
      <ConsentProblem
        title="This link doesn't work"
        description="Start the connection again from your assistant's app."
      />
    );
  const loading = (
    <main className="fixed inset-0 grid place-items-center bg-background">
      <Spinner aria-label="Loading" />
    </main>
  );
  if (step === "loading") return loading;
  const errors = [context.error, decide.error];
  if (step === "dead" || errors.some(refusedRequest))
    return <ConsentProblem title="This link has expired" description={invalidRequestNotice} />;
  if (step === "used" || errors.some(usedRequest))
    return <ConsentProblem title="This link was already used" description={usedRequestNotice} />;
  if (step === "sign-in")
    return (
      <ConsentProblem
        title="Sign in to continue"
        description="Sign in with the account that added this assistant."
        action={{
          label: "Sign in",
          onClick: () => void router.navigate({ to: "/login", search: { oauth } }),
        }}
      />
    );
  const failure = context.error instanceof ApiError ? context.error : undefined;
  if (!verified || failure?.reason === "EMAIL_NOT_VERIFIED")
    return <ConsentProblem title="Verify your email" description={verifyThenConnect} />;

  if (context.isError)
    return (
      <ConsentProblem
        title="You can't allow this connection"
        description={
          failure?.userMessage ||
          "We couldn't load this request. Start again from your assistant's app."
        }
      />
    );
  if (!context.data) return loading;
  return (
    <ConsentScreen
      context={context.data}
      decision={decide.variables?.accept === false ? "cancel" : "allow"}
      pending={decide.isPending || decide.isSuccess}
      error={decide.error}
      onAllow={() => decide.mutate({ oauthQuery, accept: true })}
      onCancel={() => decide.mutate({ oauthQuery, accept: false })}
    />
  );
}
