import { View } from "react-native";

import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import type { SharingInvitation } from "@/features/messaging/types";
import { MutationError } from "@/features/records/ui/states";
import { Globe, RefreshCw } from "lucide-react-native";

export type InvitationOutcome =
  | { kind: "pending" }
  | { kind: "declined" }
  | { kind: "approval-required" }
  | { kind: "accepted"; organizationId: string; conversationId: string | null; here: boolean };

/** The web's connection invitation: who invites, your workspace, then Connect or Decline. */
export function InvitationReviewView({
  invitation,
  organizations,
  organizationId,
  available,
  busy,
  error,
  outcome,
  onChooseOrganization,
  onAccept,
  onDecline,
  onOpen,
  onCheckApproval,
}: {
  invitation: SharingInvitation;
  organizations: { id: string; name: string }[];
  organizationId: string;
  available: boolean;
  busy: boolean;
  error: unknown;
  outcome: InvitationOutcome;
  onChooseOrganization: () => void;
  onAccept: () => void;
  onDecline: () => void;
  onOpen: () => void;
  onCheckApproval: () => void;
}) {
  const workspace = organizations.find((org) => org.id === organizationId)?.name;
  const respond = outcome.kind === "pending" && available;
  return (
    <View className="gap-5">
      {respond ? (
        <View className="flex-row items-start gap-3 rounded-lg border border-border p-3">
          <View className="size-8 items-center justify-center rounded-lg bg-muted">
            <Icon as={Globe} className="size-4 text-foreground" />
          </View>
          <View className="min-w-0 flex-1 gap-1">
            <Text className="text-sm">
              <Text className="text-sm font-medium">{invitation.hostName}</Text> invited your
              organization to connect.
            </Text>
            <Text className="text-sm text-muted-foreground">{`Invited email: ${invitation.email}`}</Text>
            <Text className="text-sm text-muted-foreground">
              Once connected, either organization can share channels with the other. An owner or
              admin of your workspace accepts. Other members can request their approval.
            </Text>
          </View>
        </View>
      ) : null}
      {outcome.kind === "pending" && !available ? (
        <Text className="text-sm text-muted-foreground">{invitationCopy(false).description}</Text>
      ) : null}
      {outcome.kind === "declined" ? (
        <Text className="text-sm" accessibilityRole="alert">
          Invitation declined. No access was granted.
        </Text>
      ) : null}
      {outcome.kind === "approval-required" ? (
        <View className="gap-2">
          <Text className="text-sm" accessibilityRole="alert">
            Approval requested. An owner or admin of your workspace must approve this connection in
            External collaboration settings. No access has been granted yet.
          </Text>
          <Button variant="outline" size="lg" onPress={onCheckApproval}>
            <Icon as={RefreshCw} className="size-4 text-foreground" />
            <Text>Check approval</Text>
          </Button>
        </View>
      ) : null}
      {outcome.kind === "accepted" ? (
        <View className="gap-2">
          <Text className="text-sm" accessibilityRole="alert">
            Invitation accepted.
          </Text>
          {!outcome.here || outcome.conversationId ? (
            <Button size="lg" onPress={onOpen} disabled={busy}>
              <Text>Continue setup</Text>
            </Button>
          ) : null}
        </View>
      ) : null}
      {respond ? (
        <>
          <View className="gap-1.5">
            <Text className="text-sm font-medium">Your workspace</Text>
            <Button
              variant="outline"
              disabled={busy || !!invitation.targetOrganizationId}
              onPress={onChooseOrganization}
              accessibilityLabel={`Your workspace: ${workspace ?? "not chosen"}`}
              className="justify-start"
            >
              <Text className={workspace ? undefined : "text-muted-foreground"}>
                {workspace ?? "Choose your workspace"}
              </Text>
            </Button>
          </View>
          <MutationError error={error} />
          <View className="gap-2">
            <Button size="lg" disabled={busy || !organizationId} onPress={onAccept}>
              <Text>Connect organizations</Text>
            </Button>
            <Button variant="outline" size="lg" disabled={busy} onPress={onDecline}>
              <Text>Decline invitation</Text>
            </Button>
          </View>
        </>
      ) : (
        <MutationError error={error} />
      )}
    </View>
  );
}

/** The screen title and description, as the web shows them above the invitation. */
export function invitationCopy(available: boolean) {
  return available
    ? {
        title: "Connection invitation",
        description:
          "Connect from your own workspace. You won't become a member of the inviting workspace.",
      }
    : {
        title: "This invitation isn't available",
        description:
          "It may have expired or been sent to another email. Sign in with the invited email, or ask the sender for a new invitation.",
      };
}
