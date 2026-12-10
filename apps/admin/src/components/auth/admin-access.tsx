import { ApiError } from "@substrate/contracts/http-result";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useEffect, useState, type ReactNode } from "react";

import { authClient } from "@/api/auth/client";
import { authError } from "@/api/auth/error";
import { OperatorContext } from "@/components/auth/operator-context";
import { SecondFactor } from "@/components/auth/second-factor";
import { SignIn } from "@/components/auth/sign-in";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ContentNotice } from "@/components/feedback/content-notice";
import { AdminShell } from "@/components/layout/admin-shell";
import { Button } from "@/components/ui/button";
import { signOutAndClear } from "@/queries/auth/sign-out";
import { operatorQuery } from "@/queries/operator/queries";

export function AdminAccess({ children }: { children: ReactNode }) {
  const session = authClient.useSession();
  const client = useQueryClient();
  const [needsSecondFactor, setNeedsSecondFactor] = useState(false);
  useEffect(() => {
    if (!session.isPending && !session.data) client.clear();
  }, [session.isPending, session.data, client]);
  if (needsSecondFactor && !session.data)
    return (
      <SecondFactor
        onCancel={() => setNeedsSecondFactor(false)}
        onVerified={() => setNeedsSecondFactor(false)}
        cancelLabel="Back to sign in"
      />
    );
  if (session.isPending) return <ContentNotice title="Checking your session" />;
  if (session.error)
    return (
      <ContentNotice
        title="Couldn't check your session"
        tone="error"
        action={
          <Button variant="outline" onClick={() => void session.refetch()}>
            Try again
          </Button>
        }
      />
    );
  if (!session.data) return <SignIn onSecondFactor={() => setNeedsSecondFactor(true)} />;
  return (
    <OperatorAccess
      key={session.data.user.id}
      userId={session.data.user.id}
      email={session.data.user.email}
    >
      {children}
    </OperatorAccess>
  );
}

function OperatorAccess({
  userId,
  email,
  children,
}: {
  userId: string;
  email: string;
  children: ReactNode;
}) {
  const client = useQueryClient();
  const identity = useQuery(operatorQuery(userId));
  const signOut = useMutation({
    mutationFn: () =>
      signOutAndClear(client, async () => {
        const result = await authClient.signOut();
        if (result.error) throw authError(result.error);
      }),
  });
  const permanent = identity.error instanceof ApiError && identity.error.status < 500;
  let content: ReactNode;
  if (signOut.isPending) content = <ContentNotice title="Signing out" />;
  else if (identity.isPending) content = <ContentNotice title="Checking operator access" />;
  else if (identity.isError)
    content = (
      <ContentNotice
        title={permanent ? "Operator access required" : "Couldn't check operator access"}
        description={actionErrorMessage(identity.error, "Check your connection and try again.")}
        tone="error"
        action={
          !permanent ? (
            <Button variant="outline" onClick={() => void identity.refetch()}>
              Try again
            </Button>
          ) : undefined
        }
      />
    );
  else if (!identity.data.mfaVerified)
    content = (
      <SecondFactor
        enrollment={!identity.data.twoFactorEnabled}
        onCancel={() => signOut.mutate()}
        cancelLabel="Sign out"
      />
    );
  else content = <OperatorContext value={identity.data}>{children}</OperatorContext>;
  return (
    <AdminShell
      email={email}
      pending={signOut.isPending}
      error={signOut.error}
      onSignOut={() => signOut.mutate()}
    >
      {content}
    </AdminShell>
  );
}
