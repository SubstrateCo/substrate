import { isInvitationExpired } from "@substrate/contracts/organizations/invitations";
import { roleLabel } from "@substrate/contracts/organizations/member-policy";

import { View } from "react-native";

import { SettingsPage } from "./settings-page";
import { useDeclineInvitationConfirm } from "@/components/organizations/decline-invitation";
import { InvitationStatus } from "@/components/organizations/invitation-status";
import { Button } from "@/components/ui/button";
import { SettingsSection } from "@/components/ui/settings-list";
import { Text } from "@/components/ui/text";
import { dateTime } from "@/features/organizations/dates";
import { useExpiryNow } from "@/features/organizations/use-expiry-now";
import { useUserInvitations } from "@/features/organizations/use-workspace-selection";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import { router } from "expo-router";
import { Mail } from "lucide-react-native";

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View className="flex-row gap-3">
      <Text className="w-20 text-sm text-muted-foreground">{label}</Text>
      <View className="flex-1">{children}</View>
    </View>
  );
}

/** Invitations to other workspaces, as the web `UserInvitations` on phones. */
export function UserInvitationsSettings() {
  const invitations = useUserInvitations();
  const now = useExpiryNow(invitations.data?.map((item) => item.expiresAt));
  const decline = useDeclineInvitationConfirm();
  const rows = (invitations.data ?? [])
    .filter((item) => item.status === "pending")
    .map((item) => ({ ...item, expired: isInvitationExpired(item.expiresAt, now) }));
  let body;
  if (invitations.isPending) body = <LoadingRows rows={3} label="Loading your invitations" />;
  else if (invitations.error)
    body = (
      <ErrorState
        error={invitations.error}
        noun="your invitations"
        onRetry={() => void invitations.refetch()}
      />
    );
  else if (!rows.length) body = <EmptyState icon={Mail} title="No pending invitations" />;
  else
    body = (
      <SettingsSection>
        {rows.map((invitation) => {
          const name = invitation.organizationName || "Organization";
          return (
            <View key={invitation.id} className="gap-3 px-4 py-4">
              <Text className="text-sm font-medium">{name}</Text>
              <View className="gap-2">
                <Detail label="Role">
                  <Text className="text-sm">{roleLabel(invitation.role)}</Text>
                </Detail>
                <Detail label="Status">
                  <InvitationStatus status="pending" expired={invitation.expired} />
                </Detail>
                <Detail label="Expires">
                  <Text className="text-sm">{dateTime(invitation.expiresAt)}</Text>
                </Detail>
              </View>
              {invitation.expired ? null : (
                <View className="flex-row gap-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={decline.pendingId === invitation.id}
                    accessibilityLabel={`Decline invitation to ${name}`}
                    onPress={() => decline.request(invitation)}
                  >
                    <Text className="text-destructive">Decline</Text>
                  </Button>
                  <Button
                    size="sm"
                    accessibilityLabel={`Accept invitation to ${name}`}
                    onPress={() =>
                      router.push({
                        pathname: "/accept-invitation/[invitationId]",
                        params: { invitationId: invitation.id },
                      })
                    }
                  >
                    <Text>Accept</Text>
                  </Button>
                </View>
              )}
            </View>
          );
        })}
      </SettingsSection>
    );
  return (
    <SettingsPage
      title="Your invitations"
      description="Invitations to join other workspaces, sent to your email address."
    >
      {body}
      {decline.dialog}
    </SettingsPage>
  );
}
