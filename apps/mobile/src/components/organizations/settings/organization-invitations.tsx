import type { OrganizationRole } from "@substrate/contracts/auth/permissions";
import { invitationFormSchema } from "@substrate/contracts/organizations/forms";
import {
  isInvitationExpired,
  type InvitationListItem,
} from "@substrate/contracts/organizations/invitations";
import { invitationRoles, roleLabel } from "@substrate/contracts/organizations/member-policy";
import { actionErrorMessage } from "@substrate/contracts/results/action-message";

import { useState } from "react";
import { View } from "react-native";

import { InvitationStatus } from "../invitation-status";
import { AuthField } from "@/components/auth/auth-field";
import { SubmitButton } from "@/components/auth/submit-button";
import { FormMessage } from "@/components/layout/form-message";
import { ConfirmDialog } from "@/components/settings/confirm-dialog";
import { SettingsBlock, SettingsPage } from "@/components/settings/settings-page";
import { Button } from "@/components/ui/button";
import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { SettingsSection } from "@/components/ui/settings-list";
import { Text } from "@/components/ui/text";
import { dateTime } from "@/features/organizations/dates";
import { useExpiryNow } from "@/features/organizations/use-expiry-now";
import {
  isInvitationEmailFailure,
  useInvitationMutations,
  useOrganizationInvitations,
} from "@/features/organizations/use-organization-invitations";
import { useFullOrganization } from "@/features/organizations/use-organization-settings";
import { PickerSheet } from "@/features/records/ui/sheet";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import { useWorkspace } from "@/features/workspace/context";
import { captureToast } from "@/lib/toast";
import * as Clipboard from "expo-clipboard";
import { ChevronDown, Copy, LockKeyhole, MailX, Send } from "lucide-react-native";

const emailFailedMessage = "Copy the invite link to share it.";

function InviteForm({
  roles,
  sending,
  disabled,
  error,
  onInvite,
}: {
  roles: ReturnType<typeof invitationRoles>;
  sending: boolean;
  disabled: boolean;
  error: Error | null;
  onInvite: (email: string, role: OrganizationRole) => void;
}) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<OrganizationRole>("member");
  const [emailError, setEmailError] = useState<string>();
  const [choosingRole, setChoosingRole] = useState(false);
  const [ownerInvite, setOwnerInvite] = useState<string>();
  const roleOption = roles.find((option) => option.value === role) ?? roles[0]!;
  const submit = () => {
    if (disabled) return;
    const parsed = invitationFormSchema.safeParse({ email, role: roleOption.value });
    if (!parsed.success) {
      setEmailError(parsed.error.issues[0]?.message);
      return;
    }
    setEmailError(undefined);
    if (roleOption.value === "owner") setOwnerInvite(parsed.data.email);
    else onInvite(parsed.data.email, roleOption.value);
  };
  return (
    <View className="gap-4">
      <AuthField
        label="Email"
        placeholder="name@company.com"
        value={email}
        onChangeText={(value) => {
          setEmail(value);
          if (emailError) setEmailError(undefined);
        }}
        error={emailError}
        keyboardType="email-address"
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="email"
        returnKeyType="send"
        onSubmitEditing={submit}
      />
      <View className="gap-2">
        <Text className="text-sm font-medium">Role</Text>
        <Button
          variant="outline"
          className="min-h-11 justify-between"
          accessibilityLabel={`Role, ${roleOption.label}`}
          onPress={() => setChoosingRole(true)}
        >
          <Text className="font-normal">{roleOption.label}</Text>
          <Icon as={ChevronDown} className="size-4 text-muted-foreground" />
        </Button>
        <Text className="text-sm text-muted-foreground">{roleOption.description}</Text>
      </View>
      <FormMessage
        error={error}
        errorDescription="We couldn’t update this invitation. Check the email and try again."
      />
      <SubmitButton
        label="Send invitation"
        pending={sending}
        disabled={disabled}
        onPress={submit}
      />
      {choosingRole ? (
        <PickerSheet
          title="Role"
          choices={roles.map(({ value, label, description }) => ({ value, label, description }))}
          value={roleOption.value}
          onSelect={setRole}
          onClose={() => setChoosingRole(false)}
        />
      ) : null}
      {ownerInvite ? (
        <ConfirmDialog
          title="Invite an owner?"
          description={`${ownerInvite} will have full control of this organization, including invitations, roles, and other owners.`}
          confirmLabel="Send owner invitation"
          pending={sending}
          onClose={() => setOwnerInvite(undefined)}
          onConfirm={() => {
            onInvite(ownerInvite, "owner");
            setOwnerInvite(undefined);
          }}
        />
      ) : null}
    </View>
  );
}

/** Invite people and manage sent invitations, as the web `OrganizationInvitations`. */
export function OrganizationInvitationsSettings() {
  const workspace = useWorkspace();
  const organization = useFullOrganization(workspace);
  const invitations = useOrganizationInvitations(workspace);
  const now = useExpiryNow(invitations.data?.map((item) => item.expiresAt));
  const { invite, cancel, link } = useInvitationMutations(workspace);
  const [confirming, setConfirming] = useState<InvitationListItem>();
  const viewerRole =
    organization.data?.members.find((member) => member.userId === workspace.userId)?.role ??
    "member";
  const roles = invitationRoles(viewerRole);
  const busy = invite.isPending || cancel.isPending;
  const rows: InvitationListItem[] = (invitations.data ?? []).map((item) => ({
    id: item.id,
    email: item.email,
    // SAFETY: Better Auth stores invitation roles from `inviteMember`, which takes only `OrganizationRole`.
    role: item.role as OrganizationRole,
    status: item.status,
    expiresAt: item.expiresAt,
    expired: isInvitationExpired(item.expiresAt, now),
  }));
  const send = (email: string, role: OrganizationRole, resend = false) => {
    const feedback = captureToast();
    cancel.reset();
    invite.mutate(
      { email, role, resend },
      {
        onSuccess: () =>
          feedback.success(resend ? "Invitation email resent." : "Invitation email sent."),
        onError: (error) => {
          if (isInvitationEmailFailure(error))
            feedback.error(
              resend
                ? "The invitation email didn’t send."
                : "Invitation created, but the email didn’t send.",
              { description: emailFailedMessage },
            );
          else if (resend)
            feedback.error(
              actionErrorMessage(error, "We couldn’t resend this invitation. Please try again."),
            );
        },
      },
    );
  };
  const copyLink = (invitation: InvitationListItem) => {
    const feedback = captureToast();
    link.mutate(invitation.id, {
      onSuccess: async (url) => {
        await Clipboard.setStringAsync(url);
        haptic("success");
        feedback.success("Invite link copied");
      },
      onError: () => feedback.error("Couldn’t copy the invite link"),
    });
  };
  if (organization.data && !roles.length)
    return (
      <SettingsPage title="Invitations" description="Bring new people into this organization.">
        <EmptyState
          icon={LockKeyhole}
          title="Only owners and admins can invite people"
          description="Ask an owner or admin of this organization to send the invitation."
        />
      </SettingsPage>
    );
  let list;
  if (invitations.isPending) list = <LoadingRows rows={3} label="Loading invitations" />;
  else if (invitations.error)
    list = (
      <ErrorState
        compact
        error={invitations.error}
        noun="invitations"
        onRetry={() => void invitations.refetch()}
      />
    );
  else if (!rows.length)
    list = (
      <EmptyState
        icon={Send}
        title="No invitations yet"
        description="Invitations you send appear here until they are accepted."
      />
    );
  else
    list = (
      <SettingsSection title="Sent invitations">
        {rows.map((invitation) => (
          <View key={invitation.id} className="gap-2 px-4 py-3">
            <View className="flex-row items-center gap-1">
              <Text className="min-w-0 flex-1 text-sm font-medium" numberOfLines={1}>
                {invitation.email}
              </Text>
              {invitation.status === "pending" ? (
                <>
                  {!invitation.expired ? (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-10"
                      accessibilityLabel={`Copy invite link for ${invitation.email}`}
                      disabled={link.isPending}
                      onPress={() => copyLink(invitation)}
                    >
                      <Icon as={Copy} className="size-4 text-muted-foreground" />
                    </Button>
                  ) : null}
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-10"
                    accessibilityLabel={`Resend invitation to ${invitation.email}`}
                    disabled={busy}
                    onPress={() => send(invitation.email, invitation.role, true)}
                  >
                    <Icon as={Send} className="size-4 text-muted-foreground" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-10"
                    accessibilityLabel={`Cancel invitation to ${invitation.email}`}
                    disabled={busy}
                    onPress={() => setConfirming(invitation)}
                  >
                    <Icon as={MailX} className="size-4 text-muted-foreground" />
                  </Button>
                </>
              ) : null}
            </View>
            <View className="flex-row flex-wrap items-center gap-x-4 gap-y-1">
              <Text className="text-sm text-muted-foreground">{roleLabel(invitation.role)}</Text>
              <InvitationStatus status={invitation.status} expired={invitation.expired} />
              <Text className="text-xs text-muted-foreground">
                Expires {dateTime(invitation.expiresAt)}
              </Text>
            </View>
          </View>
        ))}
      </SettingsSection>
    );
  return (
    <SettingsPage title="Invitations" description="Bring new people into this organization.">
      <SettingsSection>
        <SettingsBlock
          title="Invite people"
          description="Invite people by email. They join with the role you pick."
        >
          {roles.length ? (
            <InviteForm
              roles={roles}
              sending={invite.isPending}
              disabled={busy}
              error={
                invite.variables?.resend || (invite.error && isInvitationEmailFailure(invite.error))
                  ? null
                  : invite.error
              }
              onInvite={(email, role) => send(email, role)}
            />
          ) : (
            <LoadingRows rows={2} label="Loading roles" />
          )}
        </SettingsBlock>
      </SettingsSection>
      {list}
      {confirming ? (
        <ConfirmDialog
          destructive
          title="Cancel this invitation?"
          description={`${confirming.email} won’t be able to join with this invitation. You can invite them again later.`}
          cancelLabel="Keep invitation"
          confirmLabel="Cancel invitation"
          pending={cancel.isPending}
          onClose={() => setConfirming(undefined)}
          onConfirm={() => {
            const feedback = captureToast();
            invite.reset();
            cancel.mutate(confirming.id, {
              onSuccess: () => feedback.success("Invitation canceled."),
              onError: (error) =>
                feedback.error(
                  actionErrorMessage(
                    error,
                    "We couldn’t cancel this invitation. Please try again.",
                  ),
                ),
            });
            setConfirming(undefined);
          }}
        />
      ) : null}
    </SettingsPage>
  );
}
