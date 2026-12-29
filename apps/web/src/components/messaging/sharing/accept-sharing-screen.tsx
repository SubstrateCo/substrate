import { useQuery } from "@tanstack/react-query";
import { Link, linkOptions, useRouter } from "@tanstack/react-router";

import { useState } from "react";

import {
  invitationOutcome,
  isPermanentFailure,
  type AcceptedWorkspace,
  type InvitationOutcome,
} from "./invitation-outcome";
import { AuthFrame } from "@/components/auth/auth-frame";
import { AuthLink, AuthNavLink } from "@/components/auth/auth-link";
import { SignOutButton } from "@/components/auth/sign-out/sign-out-button";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { OptionSelect } from "@/components/forms/option-select";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { useExpiryTime } from "@/hooks/timing/use-expiry-time";
import { isDesktop } from "@/lib/desktop/bridges";
import {
  useAcceptSharingInvitation,
  useActivateSharingOrganization,
  useDeclineSharingInvitation,
} from "@/queries/messaging/sharing/mutations";
import {
  sharingInvitationOptions,
  type SharingInvitation,
} from "@/queries/messaging/sharing/options";
import { organizationsQueryOptions } from "@/queries/organizations/options";
import { Globe, RefreshCw } from "lucide-react";

const invitationCopy = {
  title: "Connection invitation",
  description:
    "Connect from your own workspace. You won’t become a member of the inviting workspace.",
};

const unavailableCopy = {
  title: "This invitation isn’t available",
  description:
    "It may have expired or been sent to another email. Sign in with the invited email, or ask the sender for a new invitation.",
};

function useInvitationActions(invitationId: string, organizationId: string) {
  const activate = useActivateSharingOrganization();
  const router = useRouter();
  const accept = useAcceptSharingInvitation(invitationId, organizationId);
  const decline = useDeclineSharingInvitation(invitationId);

  const activateShared = (result: AcceptedWorkspace) => {
    const conversationId = result.conversationId ?? undefined;
    const destination = isDesktop()
      ? linkOptions({
          to: "/messages",
          search: { workspaceId: result.organizationId, conversationId },
        })
      : linkOptions({ to: "/setup/complete", search: { conversationId } });
    activate.mutate({
      organizationId: result.organizationId,
      destination: router.buildLocation(destination).href,
    });
  };

  return {
    result: accept.data,
    declined: decline.isSuccess,
    error: accept.error ?? decline.error ?? activate.error,
    busy: accept.isPending || decline.isPending || activate.isPending,
    opening: activate.isPending,
    activateShared,
    connect: () =>
      accept.mutate(undefined, {
        onSuccess: (result) => {
          if (result.status === "accepted") activateShared(result);
        },
      }),
    decline: () => decline.mutate(),
  };
}

export function AcceptSharingScreen({ invitationId }: { invitationId: string }) {
  const invite = useQuery(sharingInvitationOptions(invitationId));
  const organizations = useQuery(organizationsQueryOptions());
  const [selected, setSelected] = useState("");
  const now = useExpiryTime(invite.data ? [invite.data.expiresAt] : undefined);
  const organizationId = invite.data?.targetOrganizationId ?? selected;
  const actions = useInvitationActions(invitationId, organizationId);
  const outcome = invitationOutcome({
    invitation: invite.data,
    result: actions.result,
    now,
    declined: actions.declined,
    error: invite.error,
  });
  const invitation = outcome.kind === "respond" ? outcome.invitation : undefined;
  const retry = () => void invite.refetch();
  const copy =
    outcome.kind === "missing" || outcome.kind === "closed" ? unavailableCopy : invitationCopy;

  return (
    <AuthFrame
      title={copy.title}
      description={copy.description}
      actions={
        <>
          <AuthNavLink to="/organizations">Workspaces</AuthNavLink>
          <SignOutButton destination={`/accept-sharing/${invitationId}`} />
        </>
      }
    >
      {invite.isPending && <LoadingState label="Loading invitation" rows={2} />}
      {invite.error &&
        (isPermanentFailure(invite.error) ? (
          <WorkspacesLink />
        ) : (
          <ErrorState
            variant="compact"
            title="Couldn’t load invitation"
            description="We couldn’t check this invitation. Please try again."
            onRetry={retry}
          />
        ))}
      {organizations.error && (
        <ErrorState
          variant="compact"
          title="Couldn’t load workspaces"
          onRetry={() => void organizations.refetch()}
        />
      )}
      {invitation ? (
        <div className="space-y-5">
          <div className="flex items-start gap-3 rounded-lg border p-3 wrap-anywhere">
            <span
              aria-hidden="true"
              className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground"
            >
              <Globe className="size-4" />
            </span>
            <div className="min-w-0 space-y-1 text-sm">
              <p>
                <span className="font-medium">{invitation.hostName}</span> invited your organization
                to connect.
              </p>
              <p className="text-muted-foreground">Invited email: {invitation.email}</p>
              <p className="text-muted-foreground">
                Once connected, either organization can share channels with the other. An owner or
                admin of your workspace accepts. Other members can request their approval.
              </p>
            </div>
          </div>
          <Field>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <FieldLabel htmlFor="sharing-organization">Your workspace</FieldLabel>
              {!invitation.targetOrganizationId && (
                <AuthLink
                  className="text-sm font-normal text-muted-foreground hover:text-foreground"
                  to="/onboarding"
                  search={{ redirect: `/accept-sharing/${invitation.id}` }}
                >
                  Create a workspace
                </AuthLink>
              )}
            </div>
            <OptionSelect
              value={organizationId}
              onChange={setSelected}
              disabled={actions.busy || !!invitation.targetOrganizationId}
              options={(organizations.data ?? [])
                .filter((org) => org.id !== invitation.hostOrganizationId)
                .map((org) => ({ value: org.id, label: org.name }))}
              trigger={{ id: "sharing-organization", width: "fill" }}
              placeholder="Choose your workspace"
            />
          </Field>
          <FormMessage error={actions.error} />
          <div className="flex flex-col gap-2">
            <PendingButton
              size="lg"
              pending={actions.busy}
              disabled={!organizationId}
              onClick={actions.connect}
            >
              Connect organizations
            </PendingButton>
            <Button variant="outline" size="lg" disabled={actions.busy} onClick={actions.decline}>
              Decline invitation
            </Button>
          </div>
        </div>
      ) : (
        <>
          <InvitationOutcomeView
            outcome={outcome}
            opening={actions.opening}
            onOpen={actions.activateShared}
            onCheckApproval={retry}
          />
          <FormMessage error={actions.error} />
        </>
      )}
    </AuthFrame>
  );
}

function InvitationOutcomeView({
  outcome,
  opening,
  onOpen,
  onCheckApproval,
}: {
  outcome: InvitationOutcome<SharingInvitation>;
  opening: boolean;
  onOpen: (workspace: AcceptedWorkspace) => void;
  onCheckApproval: () => void;
}) {
  if (outcome.kind === "declined")
    return <FormMessage message="Invitation declined. No access was granted." />;
  if (outcome.kind === "accepted")
    return (
      <>
        <FormMessage message="Invitation accepted." />
        <div className="grid min-w-0 grid-cols-1">
          <PendingButton size="lg" pending={opening} onClick={() => onOpen(outcome.workspace)}>
            Continue setup
          </PendingButton>
        </div>
      </>
    );
  if (outcome.kind === "approval")
    return (
      <>
        <p role="status" className="text-sm">
          Approval requested. An owner or admin of your workspace must approve this connection in
          External collaboration settings. No access has been granted yet.
        </p>
        <div className="grid min-w-0 grid-cols-1">
          <Button variant="outline" size="lg" onClick={onCheckApproval}>
            <RefreshCw aria-hidden="true" /> Check approval
          </Button>
        </div>
      </>
    );
  return outcome.kind === "closed" ? <WorkspacesLink /> : null;
}

function WorkspacesLink() {
  return (
    <div className="grid min-w-0 grid-cols-1">
      <Button asChild size="lg">
        <Link to="/organizations">Go to your workspaces</Link>
      </Button>
    </div>
  );
}
