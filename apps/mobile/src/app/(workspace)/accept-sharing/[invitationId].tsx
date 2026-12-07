import { ScrollView } from "react-native";

import { InvitationReview } from "@/components/messaging/sharing/invitation-review";
import { ScreenHeader, WorkspaceScreen } from "@/components/workspace/screen";
import { useWorkspace } from "@/features/workspace/context";
import { useWorkspaceNavigation } from "@/features/workspace/use-workspace-navigation";
import { firstParam } from "@/lib/navigation";
import { useLocalSearchParams } from "expo-router";

/** A connection invitation from another organization, as the web's accept-sharing screen. */
export default function AcceptSharingRoute() {
  const { organizationId } = useWorkspace();
  const navigation = useWorkspaceNavigation();
  const params = useLocalSearchParams<{ invitationId: string }>();
  const invitationId = firstParam(params.invitationId) ?? "";
  return (
    <WorkspaceScreen testID="accept-sharing">
      <ScreenHeader title="Invitation" onBack={() => navigation.back("/messages")} />
      <ScrollView className="flex-1" contentContainerClassName="gap-5 px-4 py-6">
        <InvitationReview
          intro
          organizationId={organizationId}
          invitationId={invitationId}
          onOpenConversation={(id) => navigation.openConversation(id)}
        />
      </ScrollView>
    </WorkspaceScreen>
  );
}
