import {
  invitationRoles,
  memberRows,
  organizationRoles,
  primaryRole,
  roleCapabilities,
  roleLabel,
  type MemberRow,
  type PendingMemberChange,
} from "@substrate/contracts/organizations/member-policy";

import { useState } from "react";
import { View } from "react-native";

import { PersonAvatar } from "@/components/messaging/shared/person-avatar";
import { ConfirmDialog } from "@/components/settings/confirm-dialog";
import { SettingsPage } from "@/components/settings/settings-page";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { SettingsSection } from "@/components/ui/settings-list";
import { Text } from "@/components/ui/text";
import { shortDate } from "@/features/organizations/dates";
import {
  useFullOrganization,
  useOrganizationMutations,
} from "@/features/organizations/use-organization-settings";
import { PickerSheet } from "@/features/records/ui/sheet";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import { useWorkspace } from "@/features/workspace/context";
import { captureToast } from "@/lib/toast";
import { router } from "expo-router";
import { ChevronDown, UserMinus, UserPlus, Users } from "lucide-react-native";

const article = (role: string) => (role === "admin" ? "an" : "a");

/** People in the workspace and what they can do, as the web `OrganizationMembers`. */
export function OrganizationMembersSettings() {
  const workspace = useWorkspace();
  const organization = useFullOrganization(workspace);
  const { changeRole, removeMember } = useOrganizationMutations(workspace);
  const [confirming, setConfirming] = useState<PendingMemberChange>();
  const [choosingRole, setChoosingRole] = useState<MemberRow>();
  const data = organization.data;
  const viewerRole =
    data?.members.find((member) => member.userId === workspace.userId)?.role ?? "member";
  const members = memberRows(data?.members ?? [], { userId: workspace.userId, role: viewerRole });
  const changing = changeRole.isPending || removeMember.isPending;
  const close = () => {
    setConfirming(undefined);
    changeRole.reset();
    removeMember.reset();
  };
  let body;
  if (organization.isPending) body = <LoadingRows label="Loading members" />;
  else if (!data)
    body = (
      <ErrorState
        error={organization.error}
        noun="members"
        onRetry={() => void organization.refetch()}
      />
    );
  else if (!members.length)
    body = (
      <EmptyState
        icon={Users}
        title="No members yet"
        description="People appear here after they accept an invitation."
      />
    );
  else
    body = (
      <SettingsSection>
        {members.map((member) => (
          <View key={member.id} className="gap-2 px-4 py-3">
            <View className="flex-row items-center gap-3">
              <PersonAvatar name={member.name} image={member.image} />
              <View className="min-w-0 flex-1">
                <Text className="text-sm font-medium" numberOfLines={1}>
                  {member.name}
                  {member.self ? (
                    <Text className="text-sm font-normal text-muted-foreground"> (you)</Text>
                  ) : null}
                </Text>
                <Text className="text-sm text-muted-foreground" numberOfLines={1}>
                  {member.email}
                </Text>
              </View>
              {member.canRemove ? (
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={changing}
                  accessibilityLabel={`Remove ${member.name}`}
                  onPress={() => setConfirming({ kind: "remove", member })}
                >
                  <Icon as={UserMinus} className="size-4 text-muted-foreground" />
                </Button>
              ) : null}
            </View>
            <View className="flex-row items-center gap-3 pl-11">
              {member.canChangeRole ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="-ml-2.5 min-h-9 gap-1 px-2.5"
                  disabled={changing}
                  accessibilityLabel={`Role for ${member.name}, ${roleLabel(member.role)}`}
                  onPress={() => setChoosingRole(member)}
                >
                  <Text className="font-normal">{roleLabel(member.role)}</Text>
                  <Icon as={ChevronDown} className="size-4 text-muted-foreground" />
                </Button>
              ) : (
                <Text className="text-sm text-muted-foreground">{roleLabel(member.role)}</Text>
              )}
              <Text className="text-xs text-muted-foreground">
                Joined {shortDate(member.joinedAt)}
              </Text>
            </View>
          </View>
        ))}
      </SettingsSection>
    );
  const pendingChange = confirming;
  return (
    <SettingsPage
      title="Members"
      description="People in this organization and what they can do."
      actions={
        data && invitationRoles(viewerRole).length > 0 ? (
          <Button
            variant="ghost"
            size="icon"
            accessibilityLabel="Invite people"
            onPress={() => router.push("/settings/organization/invitations")}
          >
            <Icon as={UserPlus} className="size-5 text-foreground" />
          </Button>
        ) : undefined
      }
    >
      {body}
      {choosingRole ? (
        <PickerSheet
          title={`Role for ${choosingRole.name}`}
          choices={organizationRoles.map(({ value, label, description }) => ({
            value,
            label,
            description,
          }))}
          value={primaryRole(choosingRole.role)}
          onSelect={(role) => {
            if (role !== primaryRole(choosingRole.role))
              setConfirming({ kind: "role", member: choosingRole, role });
          }}
          onClose={() => setChoosingRole(undefined)}
        />
      ) : null}
      {pendingChange?.kind === "remove" ? (
        <ConfirmDialog
          destructive
          title={`Remove ${pendingChange.member.name}?`}
          description="They lose access to this organization’s conversations, projects, and tasks right away. You can invite them again later."
          confirmLabel="Remove member"
          pending={changing}
          error={removeMember.error}
          errorDescription="We couldn’t remove this member. Please try again."
          onClose={close}
          onConfirm={() => {
            const feedback = captureToast();
            removeMember.mutate(pendingChange.member.id, {
              onSuccess: () => {
                feedback.success("Member removed");
                close();
              },
            });
          }}
        />
      ) : null}
      {pendingChange?.kind === "role" ? (
        <ConfirmDialog
          title={`Make ${pendingChange.member.name} ${article(pendingChange.role)} ${roleLabel(pendingChange.role).toLowerCase()}?`}
          description={`${pendingChange.member.name} is ${article(primaryRole(pendingChange.member.role))} ${roleLabel(pendingChange.member.role).toLowerCase()} now. As ${article(pendingChange.role)} ${roleLabel(pendingChange.role).toLowerCase()}, they can ${roleCapabilities[pendingChange.role]}`}
          confirmLabel={`Make ${pendingChange.role}`}
          pending={changing}
          error={changeRole.error}
          errorDescription="We couldn’t change this role. Please try again."
          onClose={close}
          onConfirm={() => {
            const feedback = captureToast();
            changeRole.mutate(
              { memberId: pendingChange.member.id, role: pendingChange.role },
              {
                onSuccess: () => {
                  feedback.success("Role changed");
                  close();
                },
              },
            );
          }}
        />
      ) : null}
    </SettingsPage>
  );
}
