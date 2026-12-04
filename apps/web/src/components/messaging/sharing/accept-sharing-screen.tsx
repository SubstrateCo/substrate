import { useQuery } from "@tanstack/react-query";
import { Link, linkOptions, useRouter } from "@tanstack/react-router";

import { useState } from "react";

import {
  invitationOutcome,
  isPermanentFailure,
  type AcceptedWorkspace,
  type InvitationOutcome,
} from "./invitation-outcome";
import type { SharingInvitation } from "@/api/messaging/sharing";
import { AuthFrame } from "@/components/auth/auth-frame";
import { AuthLink, AuthNavLink } from "@/components/auth/auth-link";
import { SignOutButton } from "@/components/auth/sign-out/sign-out-button";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { OptionSelect } from "@/components/forms/option-select";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import { useExpiryTime } from "@/hooks/timing/use-expiry-time";
import { isDesktop } from "@/lib/desktop/auth";
import {
  useAcceptSharingInvitation,
  useActivateSharingOrganization,
  useDeclineSharingInvitation,
} from "@/queries/messaging/sharing/mutations";
import { sharingInvitationOptions } from "@/queries/messaging/sharing/options";
import { organizationsQueryOptions } from "@/queries/organizations/options";
import { Globe, RefreshCw } from "lucide-react";

function useSharingActivation() {
  const activate = useActivateSharingOrganization();
  const router = useRouter();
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
  return { activate, activateShared };
}

export function AcceptSharingScreen({ invitationId }: { invitationId: string }) {
  const invite = useQuery(sharingInvitationOptions(invitationId));
  const organizations = useQuery(organizationsQueryOptions());
  const [selected, setSelected] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const now = useExpiryTime(invite.data ? [invite.data.expiresAt] : undefined);
  const organizationId = invite.data?.targetOrganizationId ?? selected;
  const { activate, activateShared } = useSharingActivation();
  const accept = useAcceptSharingInvitation(invitationId, organizationId);
  const decline = useDeclineSharingInvitation(invitationId);
  const path = `/accept-sharing/${invitationId}`;
  const outcome = invitationOutcome({
    invitation: invite.data,
    result: accept.data,
    now,
    declined: decline.isSuccess,
    error: invite.error,
  });
  const mutationError = accept.error ?? decline.error ?? activate.error;
  const busy = accept.isPending || decline.isPending || activate.isPending;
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
          <SignOutButton destination={path} />
        </>
      }
    >
      <InvitationLoadNotice loading={invite.isPending} error={invite.error} onRetry={retry} />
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
                <span className="font-medium">{invitation.hostName}</span>{" "}
                {invitation.kind === "connection" ? (
                  "invited your organization to connect."
                ) : (
                  <>
                    invited you to{" "}
                    <span className="font-medium">{invitation.name ?? "a conversation"}</span>.
                  </>
                )}
              </p>
              <p className="text-muted-foreground">Invited email: {invitation.email}</p>
              <p className="text-muted-foreground">
                {invitation.purpose === "organization"
                  ? "An owner or admin must approve for your workspace. Other members can request approval."
                  : "Only you are invited. Other members of your workspace don’t get access."}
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
              disabled={busy || !!invitation.targetOrganizationId}
              options={(organizations.data ?? [])
                .filter((org) => org.id !== invitation.hostOrganizationId)
                .map((org) => ({ value: org.id, label: org.name }))}
              trigger={{ id: "sharing-organization", className: "w-full" }}
              placeholder="Choose your workspace"
            />
          </Field>
          <Field orientation="horizontal" className="items-start">
            <Checkbox
              id="accept-sharing-history"
              className="mt-0.5"
              checked={confirmed}
              onCheckedChange={(value) => setConfirmed(value === true)}
              disabled={busy}
            />
            <FieldLabel htmlFor="accept-sharing-history">
              {invitation.kind === "connection"
                ? "I approve connecting these organizations. Channels and records are not shared automatically."
                : "I understand that participants can read the full conversation history. Linked private records are not shared."}
            </FieldLabel>
          </Field>
          <FormMessage error={mutationError} />
          <div className="flex flex-col gap-2">
            <PendingButton
              className="w-full"
              size="lg"
              pending={busy}
              disabled={!organizationId || !confirmed}
              onClick={() =>
                accept.mutate(undefined, {
                  onSuccess: (result) => {
                    if (result.status === "accepted") activateShared(result);
                  },
                })
              }
            >
              Accept invitation
            </PendingButton>
            <Button
              variant="outline"
              size="lg"
              className="w-full"
              disabled={busy}
              onClick={() => decline.mutate()}
            >
              Decline invitation
            </Button>
          </div>
        </div>
      ) : (
        <InvitationOutcomeView
          outcome={outcome}
          opening={activate.isPending}
          onOpen={activateShared}
          onCheckApproval={retry}
        />
      )}
      {outcome.kind !== "respond" && <FormMessage error={mutationError} />}
    </AuthFrame>
  );
}

const invitationCopy = {
  title: "External collaboration invitation",
  description: "Join from your own workspace. You won’t become a member of the inviting workspace.",
};

const unavailableCopy = {
  title: "This invitation isn’t available",
  description:
    "It may have expired or been sent to another email. Sign in with the invited email, or ask the sender for a new invitation.",
};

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
        <FormMessage message="Invitation accepted. Your access is saved." />
        <PendingButton
          className="w-full"
          size="lg"
          pending={opening}
          onClick={() => onOpen(outcome.workspace)}
        >
          Continue setup
        </PendingButton>
      </>
    );
  if (outcome.kind === "approval")
    return (
      <>
        <p role="status" className="text-sm">
          Approval requested. An owner or admin of your workspace must approve this connection in
          External collaboration settings. No access has been granted yet.
        </p>
        <Button variant="outline" size="lg" className="w-full" onClick={onCheckApproval}>
          <RefreshCw aria-hidden="true" />
          Check approval
        </Button>
      </>
    );
  if (outcome.kind === "closed") return <WorkspacesLink />;
  return null;
}

function InvitationLoadNotice({
  loading,
  error,
  onRetry,
}: {
  loading: boolean;
  error: Error | null;
  onRetry: () => void;
}) {
  return (
    <>
      {loading && <LoadingState label="Loading invitation" rows={2} />}
      {error &&
        (isPermanentFailure(error) ? (
          <WorkspacesLink />
        ) : (
          <ErrorState
            variant="compact"
            title="Couldn’t load invitation"
            description="We couldn’t check this invitation. Please try again."
            onRetry={onRetry}
          />
        ))}
    </>
  );
}

function WorkspacesLink() {
  return (
    <Button asChild className="w-full" size="lg">
      <Link to="/organizations">Go to your workspaces</Link>
    </Button>
  );
}
