import { isInvitationUnavailableCode } from "@substrate/contracts/auth/error-messages";
import {
  invitationCopy,
  invitationScreenState,
  type ReceivedInvitation,
} from "@substrate/contracts/organizations/invitations";
import { roleLabel } from "@substrate/contracts/organizations/member-policy";

import { View } from "react-native";

import { useDeclineInvitationConfirm } from "./decline-invitation";
import { WorkspaceTile } from "./workspace-tile";
import { useAuth } from "@/auth/provider";
import { AuthFrame } from "@/components/auth/auth-frame";
import { AuthNavButton } from "@/components/auth/auth-link";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { SubmitButton } from "@/components/auth/submit-button";
import { FormMessage } from "@/components/layout/form-message";
import { Text } from "@/components/ui/text";
import { AuthFailure } from "@/features/auth/result";
import { useExpiryNow } from "@/features/organizations/use-expiry-now";
import {
  useAcceptInvitation,
  useActivateWorkspace,
  useInvitation,
} from "@/features/organizations/use-workspace-selection";
import { ErrorState, LoadingRows } from "@/features/records/ui/states";
import { router } from "expo-router";

function InvitationDetails({ invitation }: { invitation: ReceivedInvitation }) {
  return (
    <View className="flex-row items-start gap-3 rounded-lg border border-border p-3">
      <WorkspaceTile name={invitation.organizationName} />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-sm font-medium">{invitation.organizationName}</Text>
        <Text className="text-sm text-muted-foreground">
          Joining as {roleLabel(invitation.role)}
        </Text>
        <Text className="text-sm text-muted-foreground">Invited email: {invitation.email}</Text>
        {invitation.inviterEmail ? (
          <Text className="text-sm text-muted-foreground">
            Invited by: {invitation.inviterEmail}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

/** Accept or decline a workspace invitation, as the web `AcceptInvitationScreen`. */
export function AcceptInvitationScreen({ invitationId }: { invitationId: string }) {
  const { session } = useAuth();
  const invitation = useInvitation(invitationId);
  const accept = useAcceptInvitation();
  const activate = useActivateWorkspace();
  const now = useExpiryNow(invitation.data ? [invitation.data.expiresAt] : undefined);
  const decline = useDeclineInvitationConfirm({
    onDeclined: () =>
      router.replace(session?.session.activeOrganizationId ? "/messages" : "/organizations"),
  });
  const state = invitationScreenState({
    invitation: invitation.data,
    unavailable:
      invitation.error instanceof AuthFailure && isInvitationUnavailableCode(invitation.error.code),
    failed: invitation.isError,
    now,
  });
  const actions = (
    <>
      <AuthNavButton onPress={() => router.replace("/organizations")}>
        <Text className="text-muted-foreground">Workspaces</Text>
      </AuthNavButton>
      <SignOutButton />
    </>
  );
  const open = (organizationId: string) =>
    activate.mutate(organizationId, { onSuccess: () => router.replace("/messages") });
  const accepted = accept.data;
  if (accepted)
    return (
      <AuthFrame title="Invitation accepted" actions={actions}>
        <FormMessage
          error={activate.error}
          errorDescription="You joined the workspace, but we couldn’t open it. Try again without accepting the invitation again."
        />
        <SubmitButton
          label="Continue setup"
          pending={activate.isPending}
          onPress={() => open(accepted.member.organizationId)}
        />
      </AuthFrame>
    );
  const copy = invitationCopy(state);
  const declining = decline.pendingId !== undefined;
  return (
    <AuthFrame title={copy.title} description={copy.description} actions={actions}>
      {state.kind === "loading" ? <LoadingRows rows={2} label="Loading invitation" /> : null}
      {state.kind === "error" ? (
        <ErrorState
          compact
          error={invitation.error}
          noun="invitation"
          onRetry={() => void invitation.refetch()}
        />
      ) : null}
      {state.kind === "missing" ? (
        <SubmitButton
          label="Go to your workspaces"
          onPress={() => router.replace("/organizations")}
        />
      ) : null}
      {state.kind === "ready" ? (
        <>
          <InvitationDetails invitation={state.invitation} />
          <FormMessage
            error={accept.error}
            errorDescription="We couldn’t accept this invitation. Please try again."
          />
          <View className="gap-3">
            <SubmitButton
              label="Accept invitation"
              pending={accept.isPending || activate.isPending}
              disabled={declining}
              onPress={() =>
                accept.mutate(invitationId, {
                  onSuccess: (result) => open(result.member.organizationId),
                })
              }
            />
            <SubmitButton
              variant="outline"
              label="Decline invitation"
              disabled={accept.isPending || declining}
              onPress={() =>
                decline.request({
                  id: invitationId,
                  organizationName: invitation.data?.organizationName,
                })
              }
            />
          </View>
          {decline.dialog}
        </>
      ) : null}
    </AuthFrame>
  );
}
