import { isInvitationExpired } from "@substrate/contracts/organizations/invitations";
import { roleLabel } from "@substrate/contracts/organizations/member-policy";
import { actionErrorMessage } from "@substrate/contracts/results/action-message";

import { useState } from "react";
import { View } from "react-native";

import { useDeclineInvitationConfirm } from "./decline-invitation";
import { InvitationStatus } from "./invitation-status";
import { WorkspaceTile } from "./workspace-tile";
import { AuthFrame } from "@/components/auth/auth-frame";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { CreateWorkspaceForm } from "@/components/organizations/create-workspace-form";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible";
import { Icon } from "@/components/ui/icon";
import { Pressable } from "@/components/ui/pressable";
import { Skeleton } from "@/components/ui/skeleton";
import { Text } from "@/components/ui/text";
import { shortDate } from "@/features/organizations/dates";
import { useExpiryNow } from "@/features/organizations/use-expiry-now";
import {
  useActivateWorkspace,
  useOrganizations,
  useUserInvitations,
} from "@/features/organizations/use-workspace-selection";
import { ErrorState } from "@/features/records/ui/states";
import { captureToast } from "@/lib/toast";
import { router } from "expo-router";
import { ChevronRight, Plus } from "lucide-react-native";

function GroupLabel({ label }: { label: string }) {
  return (
    <Text role="heading" aria-level={2} className="text-xs font-medium text-muted-foreground">
      {label}
    </Text>
  );
}

/**
 * Choose a workspace, as the web `OrganizationSelection`: create one, answer invitations, or open
 * a workspace the person belongs to. `onOpened` runs once the chosen workspace is active.
 */
export function WorkspaceSelection({ onOpened }: { onOpened: () => void }) {
  const organizations = useOrganizations();
  const invitations = useUserInvitations();
  const select = useActivateWorkspace();
  const decline = useDeclineInvitationConfirm();
  const now = useExpiryNow(invitations.data?.map((item) => item.expiresAt));
  const [creating, setCreating] = useState(false);
  const pending = (invitations.data ?? [])
    .filter((item) => item.status === "pending")
    .map((item) => ({ ...item, expired: isInvitationExpired(item.expiresAt, now) }));
  const listed = organizations.data ?? [];
  const loading = organizations.isPending || invitations.isPending;
  const collapsible = listed.length > 0 || pending.some((item) => !item.expired);
  const showCreate = creating || (!loading && !collapsible);
  const openingId = select.isPending ? select.variables : undefined;
  return (
    <AuthFrame title="Choose a workspace" actions={<SignOutButton />}>
      <Collapsible open={showCreate} onOpenChange={setCreating}>
        {showCreate ? null : (
          <Button
            variant="ghost"
            size="sm"
            className="-ml-2.5 min-h-9 self-start px-2.5"
            onPress={() => setCreating(true)}
          >
            <Icon as={Plus} className="size-4 text-muted-foreground" />
            <Text className="text-muted-foreground">Create a workspace</Text>
          </Button>
        )}
        <CollapsibleContent>
          <View className="gap-4">
            {collapsible ? <View className="h-px bg-border" /> : null}
            <View className="flex-row items-center justify-between gap-2">
              <Text role="heading" aria-level={2} className="text-sm font-medium">
                Create a workspace
              </Text>
              {collapsible ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="-mr-2.5 min-h-9"
                  onPress={() => setCreating(false)}
                >
                  <Text>Cancel</Text>
                </Button>
              ) : null}
            </View>
            <CreateWorkspaceForm onOpened={onOpened} />
          </View>
        </CollapsibleContent>
      </Collapsible>
      {pending.length > 0 || invitations.error ? (
        <View className="gap-2">
          <GroupLabel label="Invitations" />
          {invitations.error ? (
            <ErrorState
              compact
              error={invitations.error}
              noun="invitations"
              onRetry={() => void invitations.refetch()}
            />
          ) : null}
          {pending.map((invitation) => {
            const name = invitation.organizationName || "Workspace";
            return (
              <View key={invitation.id} className="gap-2 py-1.5">
                <View className="flex-row items-center gap-3">
                  <WorkspaceTile name={name} />
                  <View className="min-w-0 flex-1">
                    <Text className="text-sm font-medium" numberOfLines={2}>
                      {name}
                    </Text>
                    {invitation.expired ? (
                      <View className="flex-row items-center gap-1">
                        <Text className="text-xs text-muted-foreground">
                          {roleLabel(invitation.role)} ·
                        </Text>
                        <InvitationStatus status="pending" expired />
                      </View>
                    ) : (
                      <Text className="text-xs text-muted-foreground">
                        {roleLabel(invitation.role)} · Expires {shortDate(invitation.expiresAt)}
                      </Text>
                    )}
                  </View>
                </View>
                {invitation.expired ? null : (
                  <View className="flex-row justify-end gap-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="min-h-9"
                      disabled={decline.pendingId === invitation.id}
                      accessibilityLabel={`Decline invitation to ${name}`}
                      onPress={() => decline.request(invitation)}
                    >
                      <Text className="text-destructive">Decline</Text>
                    </Button>
                    <Button
                      size="sm"
                      className="min-h-9"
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
        </View>
      ) : null}
      {decline.dialog}
      {organizations.error ? (
        <ErrorState
          compact
          error={organizations.error}
          noun="workspaces"
          onRetry={() => void organizations.refetch()}
        />
      ) : null}
      {organizations.isPending || listed.length > 0 ? (
        <View className="gap-2" accessibilityState={{ busy: organizations.isPending }}>
          <GroupLabel label="Your workspaces" />
          <View className="-mx-2.5">
            {organizations.isPending
              ? [0, 1].map((index) => (
                  <View
                    key={index}
                    className="min-h-11 flex-row items-center gap-3 px-2.5 py-1.5"
                    accessibilityLabel="Loading workspace"
                  >
                    <WorkspaceTile />
                    <Skeleton className="h-3.5 w-36" />
                  </View>
                ))
              : listed.map((organization) => (
                  <Pressable
                    key={organization.id}
                    role="button"
                    pressScale={false}
                    accessibilityLabel={organization.name}
                    accessibilityState={{
                      busy: openingId === organization.id,
                      disabled: openingId !== undefined,
                    }}
                    disabled={openingId !== undefined}
                    className="min-h-11 flex-row items-center gap-3 rounded-md px-2.5 py-1.5 active:bg-row-hover"
                    onPress={() => {
                      const feedback = captureToast();
                      select.mutate(organization.id, {
                        onSuccess: onOpened,
                        onError: (error) =>
                          feedback.error(
                            actionErrorMessage(
                              error,
                              "We couldn’t open this workspace. Try selecting it again.",
                            ),
                          ),
                      });
                    }}
                  >
                    <WorkspaceTile
                      name={organization.name}
                      logo={organization.logo}
                      opening={openingId === organization.id}
                    />
                    <Text className="min-w-0 flex-1 text-sm font-medium" numberOfLines={1}>
                      {organization.name}
                    </Text>
                    <Icon as={ChevronRight} className="size-4 text-muted-foreground opacity-60" />
                  </Pressable>
                ))}
          </View>
        </View>
      ) : null}
    </AuthFrame>
  );
}
