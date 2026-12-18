import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";

import { WorkspaceTile } from "../../workspace-tile";
import { isInvitationUnavailable } from "@/api/access-failure";
import { AuthFrame } from "@/components/auth/auth-frame";
import { AuthNavLink } from "@/components/auth/auth-link";
import { SignOutButton } from "@/components/auth/sign-out/sign-out-button";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { useDeclineInvitationConfirm } from "@/components/organizations/invitations/accept/use-decline-invitation";
import { Button } from "@/components/ui/button";
import { useExpiryTime } from "@/hooks/timing/use-expiry-time";
import { isDesktop } from "@/lib/desktop/bridges";
import { invitationScreenState } from "@/lib/organizations/invitations";
import { roleLabel } from "@/lib/organizations/member-policy";
import { sessionQueryOptions } from "@/queries/auth/session";
import { invitationQueryOptions } from "@/queries/organizations/invitations/options";
import {
  useAcceptInvitation,
  useActivateOrganization,
} from "@/queries/organizations/selection-mutations";

export function AcceptInvitationScreen({ invitationId }: { invitationId: string }) {
  const invitation = useQuery(invitationQueryOptions(invitationId));
  const session = useQuery({ ...sessionQueryOptions(), staleTime: Infinity });
  const navigate = useNavigate();
  const now = useExpiryTime(invitation.data ? [invitation.data.expiresAt] : undefined);
  const activate = useActivateOrganization(isDesktop() ? "/messages" : "/setup/complete");
  const accept = useAcceptInvitation(invitationId);
  const decline = useDeclineInvitationConfirm({
    onDeclined: () =>
      void navigate({
        to: session.data?.session.activeOrganizationId ? "/messages" : "/organizations",
      }),
  });
  const state = invitationScreenState({
    invitation: invitation.data,
    unavailable: isInvitationUnavailable(invitation.error),
    failed: invitation.isError,
    now,
  });
  const actions = (
    <>
      <AuthNavLink to="/organizations">Workspaces</AuthNavLink>
      <SignOutButton destination={`/accept-invitation/${encodeURIComponent(invitationId)}`} />
    </>
  );
  if (accept.data) {
    const orgId = accept.data.member.organizationId;
    return (
      <AuthFrame title="Invitation accepted" actions={actions}>
        <FormMessage
          error={activate.error}
          errorDescription="You joined the workspace, but we couldn’t open it. Try again without accepting the invitation again."
        />
        <div className="grid grid-cols-1">
          <PendingButton
            size="lg"
            pending={activate.isPending}
            onClick={() => activate.mutate(orgId)}
          >
            Continue setup
          </PendingButton>
        </div>
      </AuthFrame>
    );
  }
  let title = "Join your team";
  if (state.kind === "ready") title = `Join ${state.invitation.organizationName}`;
  else if (state.kind === "missing") title = "This invitation isn’t available";
  const description =
    state.kind === "missing"
      ? "It may have expired, been canceled, or been sent to another email. Sign in with the invited email, or ask the owner for a new invitation."
      : undefined;
  const declining = decline.pendingId !== undefined;
  return (
    <AuthFrame title={title} description={description} actions={actions}>
      {state.kind === "loading" && <LoadingState label="Loading invitation" rows={2} />}
      {state.kind === "error" && (
        <ErrorState
          variant="compact"
          title="Couldn’t load invitation"
          description="We couldn’t check this invitation. Please try again."
          onRetry={() => void invitation.refetch()}
        />
      )}
      {state.kind === "missing" && (
        <div className="grid grid-cols-1">
          <Button asChild size="lg">
            <Link to="/organizations">Go to your workspaces</Link>
          </Button>
        </div>
      )}
      {state.kind === "ready" && (
        <>
          <div className="flex items-start gap-3 rounded-lg border p-3 wrap-anywhere">
            <WorkspaceTile name={state.invitation.organizationName} />
            <dl className="min-w-0 space-y-0.5 text-sm">
              <dt className="sr-only">Workspace</dt>
              <dd className="font-medium">{state.invitation.organizationName}</dd>
              <dt className="sr-only">Role</dt>
              <dd className="text-muted-foreground">
                Joining as {roleLabel(state.invitation.role)}
              </dd>
              <dt className="sr-only">Invited email</dt>
              <dd className="text-muted-foreground">Invited email: {state.invitation.email}</dd>
              {state.invitation.inviterEmail && (
                <>
                  <dt className="sr-only">Invited by</dt>
                  <dd className="text-muted-foreground">
                    Invited by: {state.invitation.inviterEmail}
                  </dd>
                </>
              )}
            </dl>
          </div>
          <FormMessage
            error={accept.error}
            errorDescription="We couldn’t accept this invitation. Please try again."
          />
          <div className="grid grid-cols-1">
            <PendingButton
              size="lg"
              pending={accept.isPending}
              disabled={declining}
              onClick={() =>
                accept.mutate(undefined, {
                  onSuccess: (result) => activate.mutate(result.member.organizationId),
                })
              }
            >
              Accept invitation
            </PendingButton>
          </div>
          <div className="grid grid-cols-1">
            <Button
              type="button"
              variant="outline"
              size="lg"
              disabled={accept.isPending || declining}
              onClick={() =>
                decline.request({
                  id: invitationId,
                  organizationName: invitation.data?.organizationName,
                })
              }
            >
              Decline invitation
            </Button>
          </div>
          {decline.dialog}
        </>
      )}
    </AuthFrame>
  );
}
