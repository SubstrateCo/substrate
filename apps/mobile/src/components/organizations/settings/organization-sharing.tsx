import { connectionInviteInput } from "@substrate/contracts/connections";
import {
  collaborationInvitations,
  memberCountLabel,
  sharedConversationName,
  sharedPartnerLabel,
  type CollaborationInvitation,
  type CollaborationTab,
  type ConnectionConfirmation,
} from "@substrate/contracts/messaging/collaboration";

import { useState, type ReactNode } from "react";
import { View } from "react-native";

import { Tag } from "@/components/agent-work/work-ui";
import { SharingSheet } from "@/components/messaging/sharing/sharing-sheet";
import { ConfirmDialog } from "@/components/settings/confirm-dialog";
import { SettingsPage } from "@/components/settings/settings-page";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Text } from "@/components/ui/text";
import {
  useConnectionAction,
  useConnections,
  useSharedConversations,
} from "@/features/messaging/queries/conversations/use-sharing";
import { TextField } from "@/features/records/ui/fields";
import { FormSheet } from "@/features/records/ui/sheet";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import { useWorkspace } from "@/features/workspace/context";
import { asHref } from "@/features/workspace/routes";
import { router } from "expo-router";
import { Globe, Inbox, Settings, Unplug } from "lucide-react-native";

const hiddenName = "A channel you can’t open";

function Row({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <View className="min-h-14 flex-row items-center gap-3 border-b border-border py-3">
      <View className="min-w-0 flex-1 gap-1.5">{children}</View>
      {action}
    </View>
  );
}

/** External collaboration, as the web settings page: connections, shared channels, invitations. */
export function OrganizationSharingSettings() {
  const { organizationId } = useWorkspace();
  const connections = useConnections(organizationId);
  const conversations = useSharedConversations(organizationId);
  const action = useConnectionAction(organizationId);
  const [tab, setTab] = useState<CollaborationTab>("connections");
  const [inviting, setInviting] = useState(false);
  const [email, setEmail] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConnectionConfirmation>();
  const [managing, setManaging] = useState<{ id: string; name: string }>();
  const admin = !!connections.data?.admin;
  const invitations = collaborationInvitations(connections.data?.invitations ?? []);

  let body: ReactNode;
  if (tab === "connections") {
    const rows = connections.data?.connections ?? [];
    body = (
      <>
        <Text className="text-sm text-muted-foreground">
          To share a channel with a connected organization, open the channel’s menu.
        </Text>
        {connections.isPending ? <LoadingRows rows={2} label="Loading connections" /> : null}
        {connections.error ? (
          <ErrorState
            compact
            error={connections.error}
            noun="connections"
            onRetry={() => void connections.refetch()}
          />
        ) : null}
        {connections.data && !rows.length ? (
          <EmptyState icon={Globe} title="No connections yet" />
        ) : null}
        <View>
          {rows.map((row) => (
            <Row
              key={row.id}
              action={
                admin && !row.disconnectedAt ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    disabled={action.isPending}
                    accessibilityLabel={`Disconnect ${row.name}`}
                    onPress={() => setConfirm({ kind: "disconnect", id: row.id, name: row.name })}
                  >
                    <Icon as={Unplug} className="size-4 text-destructive" />
                  </Button>
                ) : undefined
              }
            >
              <Text className="text-sm font-medium">{row.name}</Text>
              <Tag label={row.disconnectedAt ? "Disconnected" : "Connected"} />
            </Row>
          ))}
        </View>
      </>
    );
  } else if (tab === "conversations") {
    const rows = conversations.data ?? [];
    body = (
      <>
        {conversations.isPending ? <LoadingRows rows={2} label="Loading shared channels" /> : null}
        {conversations.error ? (
          <ErrorState
            compact
            error={conversations.error}
            noun="shared channels"
            onRetry={() => void conversations.refetch()}
          />
        ) : null}
        {conversations.data && !rows.length ? (
          <EmptyState
            icon={Globe}
            title="No shared channels"
            description="Share a channel from its menu."
          />
        ) : null}
        <View>
          {rows.map((row) => {
            const name = sharedConversationName(row);
            const open = () => setManaging({ id: row.id, name: name ?? hiddenName });
            return (
              <Row
                key={row.id}
                action={
                  <Button
                    variant="ghost"
                    size="icon"
                    accessibilityLabel={`Manage sharing for ${name ?? "a channel you can’t open"}`}
                    onPress={open}
                  >
                    <Icon as={Settings} className="size-4 text-foreground" />
                  </Button>
                }
              >
                <View className="flex-row items-center gap-2">
                  <Icon as={Globe} className="size-4 text-muted-foreground" />
                  <Text
                    className={
                      name ? "shrink text-sm font-medium" : "shrink text-sm text-muted-foreground"
                    }
                  >
                    {name ?? hiddenName}
                  </Text>
                </View>
                <Text className="text-sm text-muted-foreground">
                  {[sharedPartnerLabel(row), memberCountLabel(row.participantCount)]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
                {row.status ? <Tag label="Shared" /> : null}
              </Row>
            );
          })}
        </View>
      </>
    );
  } else
    body = (
      <>
        {connections.isPending ? <LoadingRows rows={2} label="Loading invitations" /> : null}
        {connections.error ? (
          <ErrorState
            compact
            error={connections.error}
            noun="invitations"
            onRetry={() => void connections.refetch()}
          />
        ) : null}
        {connections.data && !invitations.length ? (
          <EmptyState icon={Inbox} title="No pending invitations" />
        ) : null}
        <View>
          {invitations.map((row) => (
            <Row
              key={row.id}
              action={
                <InvitationAction row={row} pending={action.isPending} onRevoke={setConfirm} />
              }
            >
              <Text className="text-sm font-medium">{row.name}</Text>
              <View className="flex-row flex-wrap items-center gap-2">
                <Text className="text-sm text-muted-foreground">{row.type}</Text>
                <Tag label={row.status} />
              </View>
            </Row>
          ))}
        </View>
      </>
    );

  return (
    <SettingsPage
      title="External collaboration"
      description="Connect a partner organization once. Then share any channel with it."
    >
      {admin ? (
        <Button
          className="self-start"
          onPress={() => {
            action.reset();
            setEmail("");
            setEmailError(null);
            setInviting(true);
          }}
        >
          <Text>Connect organization</Text>
        </Button>
      ) : null}
      <View className="gap-3">
        <SegmentedControl<CollaborationTab>
          variant="line"
          accessibilityLabel="External collaboration sections"
          value={tab}
          onValueChange={setTab}
          options={[
            { value: "connections", label: "Connections" },
            { value: "conversations", label: "Shared channels" },
            { value: "invitations", label: "Invitations", count: invitations.length },
          ]}
        />
        {body}
      </View>
      {inviting ? (
        <FormSheet
          title="Connect organization"
          description="Email a partner to connect your workspaces. After an owner or admin accepts, either organization can share channels with the other."
          saveLabel="Send connection invitation"
          dirty={!!email}
          pending={action.isPending}
          error={action.error}
          onClose={() => setInviting(false)}
          onSave={() => {
            const parsed = connectionInviteInput.shape.email.safeParse(email.trim());
            if (!parsed.success) {
              setEmailError(
                email.trim()
                  ? "Enter a valid email address."
                  : "Enter your partner’s email address.",
              );
              return;
            }
            action.mutate(
              { kind: "invite", email: parsed.data },
              { onSuccess: () => setInviting(false) },
            );
          }}
        >
          <TextField
            label="Partner email"
            value={email}
            onChange={(value) => {
              setEmail(value);
              setEmailError(null);
            }}
            error={emailError}
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            maxLength={320}
          />
        </FormSheet>
      ) : null}
      {confirm ? (
        <ConfirmDialog
          title={
            confirm.kind === "disconnect"
              ? `Disconnect ${confirm.name}?`
              : `Revoke the invitation to ${confirm.name}?`
          }
          description={
            confirm.kind === "disconnect"
              ? "Partner access to shared channels stops for both organizations. Earlier messages stay. Reconnecting does not restore channel access."
              : "This connection invitation will stop working."
          }
          confirmLabel={
            confirm.kind === "disconnect" ? "Disconnect organization" : "Revoke invitation"
          }
          destructive
          pending={action.isPending}
          error={action.error}
          onConfirm={() =>
            action.mutate(
              { kind: confirm.kind, id: confirm.id },
              { onSuccess: () => setConfirm(undefined) },
            )
          }
          onClose={() => setConfirm(undefined)}
        />
      ) : null}
      {managing ? (
        <SharingSheet
          organizationId={organizationId}
          conversationId={managing.id}
          name={managing.name}
          onClose={() => setManaging(undefined)}
        />
      ) : null}
    </SettingsPage>
  );
}

function InvitationAction({
  row,
  pending,
  onRevoke,
}: {
  row: CollaborationInvitation;
  pending: boolean;
  onRevoke: (confirmation: ConnectionConfirmation) => void;
}) {
  if (row.incoming)
    return (
      <Button
        size="sm"
        variant="outline"
        accessibilityLabel={`Review ${row.name}`}
        onPress={() => router.push(asHref(`/accept-sharing/${row.id}`))}
      >
        <Text>Review</Text>
      </Button>
    );
  return (
    <Button
      size="sm"
      variant="ghost"
      disabled={pending}
      accessibilityLabel={`Revoke the invitation to ${row.name}`}
      onPress={() => onRevoke({ kind: "revoke", id: row.id, name: row.name })}
    >
      <Text className="text-destructive">Revoke</Text>
    </Button>
  );
}
