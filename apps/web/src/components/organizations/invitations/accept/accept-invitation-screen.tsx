import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";

import { AuthFrame } from "../../../auth/auth-frame";
import { AuthNavLink } from "../../../auth/auth-link";
import { PendingButton } from "../../../feedback/actions/pending-button";
import { ErrorState } from "../../../feedback/states/error-state";
import { WorkspaceTile } from "../../workspace-tile";
import { isInvitationUnavailable } from "@/api/access-failure";
import { SignOutButton } from "@/components/auth/sign-out/sign-out-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { useDeclineInvitationConfirm } from "@/components/organizations/invitations/accept/use-decline-invitation";
import { Button } from "@/components/ui/button";
import { useExpiryTime } from "@/hooks/timing/use-expiry-time";
import { isDesktop } from "@/lib/desktop/auth";
import { invitationScreenState, type InvitationScreenState } from "@/lib/organizations/invitations";
import { roleLabel } from "@/lib/organizations/member-policy";
import { sessionQueryOptions } from "@/queries/auth/session";
import { invitationQueryOptions } from "@/queries/organizations/invitations/options";
import {
  useActivateOrganization,
  useAcceptInvitation,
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
  const accepted = accept.data;
  const actions = (
    <>
      <AuthNavLink to="/organizations">Workspaces</AuthNavLink>
      <SignOutButton destination={`/accept-invitation/${encodeURIComponent(invitationId)}`} />
    </>
  );
  if (accepted) {
    return (
      <AuthFrame
        title="Invitation accepted"
        description="You’re a member now. Continue to open the workspace."
        actions={actions}
      >
        <FormMessage
          error={activate.error}
          errorDescription="You joined the workspace, but we couldn’t open it. Try again without accepting the invitation again."
        />
        <PendingButton
          className="w-full"
          size="lg"
          pending={activate.isPending}
          onClick={() => activate.mutate(accepted.member.organizationId)}
        >
          Continue setup
        </PendingButton>
      </AuthFrame>
    );
  }
  const { title, description } = invitationCopy(state);
  const onRetry = () => void invitation.refetch();
  const declining = decline.pendingId !== undefined;
  return (
    <AuthFrame title={title} description={description} actions={actions}>
      {state.kind === "loading" && <LoadingState label="Loading invitation" rows={2} />}
      {state.kind === "error" && (
        <ErrorState
          variant="compact"
          title="Couldn’t load invitation"
          description="We couldn’t check this invitation. Please try again."
          onRetry={onRetry}
        />
      )}
      {state.kind === "missing" && (
        <Button asChild className="w-full" size="lg">
          <Link to="/organizations">Go to your workspaces</Link>
        </Button>
      )}
      {state.kind === "ready" && (
        <>
          {invitation.isError && (
            <StaleNotice title="This invitation may be out of date." onRetry={onRetry} />
          )}
          <InvitationDetails invitation={state.invitation} />
          <FormMessage
            error={accept.error}
            errorDescription="We couldn’t accept this invitation. Please try again."
          />
          <PendingButton
            className="w-full"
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
          <Button
            type="button"
            variant="outline"
            className="w-full"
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
          {decline.dialog}
        </>
      )}
    </AuthFrame>
  );
}

type Invitation = { organizationName: string; role: string; email: string; inviterEmail?: string };

function invitationCopy(state: InvitationScreenState<Invitation>) {
  if (state.kind === "ready")
    return {
      title: `Join ${state.invitation.organizationName}`,
      description: "You were invited to this workspace. Accept to open it.",
    };
  if (state.kind === "missing")
    return {
      title: "This invitation isn’t available",
      description:
        "It may have expired, been canceled, or been sent to another email. Sign in with the invited email, or ask the owner for a new invitation.",
    };
  return {
    title: "Join your team",
    description: "You were invited to this workspace. Accept to open it.",
  };
}

function InvitationDetails({ invitation }: { invitation: Invitation }) {
  return (
    <div className="flex items-start gap-3 rounded-lg border p-3 wrap-anywhere">
      <WorkspaceTile name={invitation.organizationName} />
      <dl className="min-w-0 space-y-0.5 text-sm">
        <dt className="sr-only">Workspace</dt>
        <dd className="font-medium">{invitation.organizationName}</dd>
        <dt className="sr-only">Role</dt>
        <dd className="text-muted-foreground">Joining as {roleLabel(invitation.role)}</dd>
        <dt className="sr-only">Invited email</dt>
        <dd className="text-muted-foreground">Invited email: {invitation.email}</dd>
        {invitation.inviterEmail && (
          <>
            <dt className="sr-only">Invited by</dt>
            <dd className="text-muted-foreground">Invited by: {invitation.inviterEmail}</dd>
          </>
        )}
      </dl>
    </div>
  );
}
